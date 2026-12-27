/**
 * 把一次工作环境调用关联到一个持久化设备操作。每次异步等待回来都重新检查操作是否还活跃；
 * 撤权先在内存中取消再异步收尾，数据库条件更新负责并发决定及单次派发。
 * 设备断开后只查询已派发操作，永远不会再次发送执行指令。
 */
import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import {
  COMPUTER_EXECUTE_MS,
  DEVICE_BROWSER_EXECUTE_MS,
  COMPUTER_IMAGE_NAME,
  computerAccessSchema,
  deviceCommand,
} from "@minibot/protocol";
import type {
  CallArgs,
  ComputerAccess,
  DeviceAction,
  DeviceClientMessage,
  DeviceOutcome,
  DeviceServerMessage,
} from "@minibot/protocol";
import type { ApiBody, DeviceRequest, DeviceStatus } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallReply, CallSource, Hub } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import {
  allowed,
  checkDestination,
  choices,
  inaccessible,
  permission,
  principal,
  type Principal,
} from "./access.service.ts";
import { createComputerScopes, type ComputerScope } from "./computer.service.ts";
import {
  activeDevice,
  associateCall,
  closeAbandoned,
  history,
  interruptOperation,
  listRules,
  lookupOperations,
  newOperation,
  transition,
  unresolved,
  type OperationRow,
} from "./operations.repository.ts";
import {
  operationError,
  presentOutcome,
  presentRecord,
  presentRequest,
} from "./operations.presenter.ts";
import { type DeviceRow, lockDevice } from "./identity.repository.ts";
import { createDeviceIdentity } from "./identity.service.ts";
import { createDeviceGrants } from "./grants.service.ts";
import { createTransfers } from "./transfer.service.ts";

type Reply = Extract<DeviceClientMessage, { type: "device.prepared" | "device.result" }>;
type Input = Extract<CallArgs["device"], { action: "request" }>;
type Prepared = Extract<Reply, { type: "device.prepared"; ok: true }>;
type CallResult = CallReply | AppError;
type Operation = {
  source: CallSource;
  actor: Principal;
  deviceName: string;
  row: OperationRow;
  operation: DeviceAction;
  response: Promise<CallResult>;
  settle: (reply: CallResult) => void;
  timer?: NodeJS.Timeout;
  prepared?: Prepared;
  grantId?: string;
  computer?: { scope: ComputerScope; access: ComputerAccess };
  browserAccess?: ComputerAccess;
  sent: boolean;
  deadline?: number;
  disconnected?: boolean;
  cancelled?: string;
  finished?: boolean;
};

const digest = (fields: unknown) =>
  createHash("sha256").update(JSON.stringify(fields)).digest("hex");
const stale = () => new AppError("conflict", "设备请求已失效，请刷新后核对");
const hidden = () => new AppError("not-found", "没有这条设备请求");
const expires = 5 * 60_000;
const timeLimit = 25_000;
const terminal = new Set<DeviceStatus>([
  "succeeded",
  "failed",
  "denied",
  "expired",
  "cancelled",
  "unknown",
]);

function immutable(
  source: CallSource,
  actor: Principal,
  device: DeviceRow,
  requestHash: string,
  toolId: string,
  context?: string,
) {
  return digest([
    source.jobId,
    source.sessionId,
    toolId,
    actor.machineId,
    actor.chatId,
    actor.chatName,
    actor.botId,
    actor.botName,
    actor.model,
    actor.origin,
    actor.person?.name,
    actor.person?.email,
    actor.machineName,
    device.id,
    device.ownerId,
    device.name,
    device.version,
    device.policy.version,
    requestHash,
    ...(context ? [context] : []),
  ]);
}

function instruction(op: Operation): Extract<DeviceServerMessage, { type: "device.prepare" }> {
  const { id, deviceId, policyVersion, scope, expiresAt } = op.row;
  return {
    type: "device.prepare",
    operationId: id,
    deviceId,
    policyVersion,
    scope,
    expiresAt: expiresAt.getTime(),
    operation: op.operation,
    ...(op.browserAccess && { browserAccess: op.browserAccess }),
    ...(op.computer && {
      computerContext: op.computer.scope.id,
      computerAccess: op.computer.access,
    }),
  };
}

function queue<T>(table: Map<string, Promise<unknown>>, key: string, work: () => Promise<T>) {
  const task = (table.get(key) ?? Promise.resolve()).then(work);
  const tail = task.catch(() => undefined);
  table.set(key, tail);
  void tail.then(() => {
    if (table.get(key) === tail) table.delete(key);
  });
  return task;
}

/** 由应用创建一次。call 只可从鉴权的 Hub 进入，决定和私有查询只使用登录成员身份。 */
export function createDeviceOperations({ db, hub, events }: { db: Db; hub: Hub; events: Events }) {
  const active = new Map<string, Operation>();
  const completed = new Map<
    string,
    Map<string, { row: OperationRow; result: CallResult; computer?: ComputerScope }>
  >();
  const transfers = createTransfers();
  const invalidated = new Set<string>();
  const operations = new Map<string, Promise<unknown>>();
  const byJob = new Map<string, Promise<unknown>>();
  const computerBlocked = new Set<string>();
  const computer = createComputerScopes((scope) => {
    identity.send(scope.deviceId, { type: "device.computer.close", computerContext: scope.id });
    for (const op of active.values()) if (op.computer?.scope === scope) cancel(op, "interrupted");
    const entries = completed.get(scope.jobId);
    for (const [id, item] of entries ?? [])
      if (item.computer === scope) {
        transfers.discard(id);
        entries?.delete(id);
      }
  });

  function revokeMatching(matches: (row: OperationRow) => boolean, reason: string) {
    for (const op of active.values()) if (matches(op.row)) cancel(op, reason);
    for (const entries of completed.values()) {
      for (const [id, { row }] of entries)
        if (matches(row)) {
          transfers.discard(id);
          entries.delete(id);
        }
    }
  }

  function refresh(deviceId: string) {
    void grants.refreshDevice(deviceId).catch(() => console.error("更新例行任务的设备状态失败"));
  }

  const identity = createDeviceIdentity({
    db,
    events,
    onDisconnect(deviceId) {
      refresh(deviceId);
      computer.clear((scope) => scope.deviceId === deviceId);
      for (const op of active.values()) {
        if (op.row.deviceId !== deviceId) continue;
        if (op.sent) op.disconnected = true;
        else cancel(op, "offline");
      }
    },
    onConnect(deviceId) {
      refresh(deviceId);
      for (const op of active.values())
        if (
          op.row.deviceId === deviceId &&
          op.sent &&
          op.disconnected &&
          !op.cancelled &&
          !op.computer
        )
          identity.send(deviceId, {
            type: "device.query",
            operationId: op.row.id,
            scope: op.row.scope,
          });
    },
    onPolicy(deviceId) {
      computer.clear((scope) => scope.deviceId === deviceId);
      revokeMatching((row) => row.deviceId === deviceId, "policy");
      refresh(deviceId);
    },
    onMessage(deviceId, message) {
      const op = active.get(message.operationId);
      if (!op || op.row.deviceId !== deviceId || op.cancelled) return;
      void queue(operations, message.operationId, async () => {
        if (!open(op)) return cancel(op, "stale");
        if (message.type === "device.prepared" && op.row.status === "preparing")
          await onPrepared(op, message);
        else if (message.type === "device.result" && op.row.status === "executing" && op.sent)
          await receive(op, message.outcome);
      }).catch(() => cancel(op, "invalid"));
    },
  });

  function grantsRevoked(ids: readonly string[]) {
    if (!ids.length) return;
    const revoked = new Set(ids);
    revokeMatching((row) => !!row.grantId && revoked.has(row.grantId), "revoked");
  }

  const grants = createDeviceGrants(db, events, identity.online, (id) => grantsRevoked([id]));

  function open(op: Operation) {
    return (
      !op.cancelled &&
      !op.finished &&
      Date.now() < (op.deadline ?? op.row.expiresAt.getTime()) &&
      (!op.computer || computer.current(op.computer.scope)) &&
      workInProgress(op.source, op.row.toolCallId, op.computer ? "computer" : "device")
    );
  }

  function arm(op: Operation, ms: number) {
    clearTimeout(op.timer);
    op.timer = setTimeout(() => cancel(op, "timeout"), Math.max(1, ms)).unref();
  }

  function announce(op: Operation) {
    const { id, jobId, toolCallId, status, ownerId } = op.row;
    const job = hub.job(jobId);
    const index =
      job?.parts.findLastIndex(
        (p) =>
          p.kind === "tool" &&
          p.tool === (op.computer ? "computer" : "device") &&
          p.id === toolCallId,
      ) ?? -1;
    const part = job?.parts[index];
    if (part?.kind === "tool" && part.state === "running")
      hub.replacePart(jobId, index, { ...part, target: "", device: { id, status } });
    events.publishToMember(ownerId, { type: "device.request", id, status });
    if (op.row.routineId)
      events.publish({ type: "changed", resource: "routines", botId: op.row.botId });
  }

  function settle(op: Operation, result: CallResult) {
    if (op.finished) return;
    op.finished = true;
    clearTimeout(op.timer);
    active.delete(op.row.id);
    if (result instanceof AppError) {
      transfers.discard(op.row.id);
      if (op.computer) computer.discard(op.computer.scope);
    }
    const key = op.row.jobId;
    if (
      hub.job(key) &&
      !invalidated.has(key) &&
      (!op.computer || (!(result instanceof AppError) && result.deviceFile))
    ) {
      const map = completed.get(key) ?? new Map();
      map.set(op.row.id, {
        row: op.row,
        result,
        ...(op.computer && { computer: op.computer.scope }),
      });
      completed.set(key, map);
    }
    announce(op);
    op.settle(result);
  }

  function cancel(op: Operation, reason: string) {
    if (op.finished || op.cancelled) return;
    op.cancelled = reason;
    clearTimeout(op.timer);
    transfers.discard(op.row.id);
    identity.send(op.row.deviceId, { type: "device.cancel", operationId: op.row.id });
    if (op.computer) computer.discard(op.computer.scope);
    const state: DeviceStatus = op.sent
      ? "unknown"
      : op.row.expiresAt.getTime() <= Date.now()
        ? "expired"
        : "cancelled";
    op.row = { ...op.row, status: state };
    announce(op);
    void queue(operations, op.row.id, async () => {
      const ended = await interruptOperation(db, op.row.id, reason, op.sent);
      if (ended) op.row = ended;
      settle(op, operationError(op.row.status, reason));
    }).catch(() => settle(op, operationError(state, reason)));
  }

  function invalidate(jobId: string) {
    if (hub.job(jobId)) invalidated.add(jobId);
    computer.clear((scope) => scope.jobId === jobId);
    for (const op of active.values()) if (op.row.jobId === jobId) cancel(op, "interrupted");
    completed.delete(jobId);
    transfers.end(jobId);
  }

  function invalidateComputer(jobId: string) {
    if (hub.job(jobId)) computerBlocked.add(jobId);
    computer.clear((scope) => scope.jobId === jobId);
  }

  function interruptMachineComputers(machineId: string) {
    for (const job of hub.running()) if (job.machineId === machineId) invalidateComputer(job.id);
  }

  hub.listen({
    onStopping(job) {
      invalidate(job.id);
    },
    onDisconnect(machineId) {
      interruptMachineComputers(machineId);
      for (const op of active.values())
        if (op.source.machineId === machineId && !op.sent) cancel(op, "offline");
    },
    onConnect(hello) {
      interruptMachineComputers(hello.machineId);
    },
    onRetryChange(job) {
      if (job.retryAt !== undefined) invalidateComputer(job.id);
    },
    onPart(job, change) {
      if (!("part" in change)) return;
      const { part } = change;
      if (
        part.kind !== "tool" ||
        (part.tool !== "computer" && part.tool !== "device") ||
        part.state === "running"
      )
        return;
      if (part.state === "error")
        computer.clear((scope) => scope.jobId === job.id && scope.toolCallId === part.id);
      for (const op of active.values())
        if (op.row.jobId === job.id && op.row.toolCallId === part.id) cancel(op, "interrupted");
      for (const [id, item] of completed.get(job.id) ?? [])
        if (item.computer && item.row.toolCallId === part.id) {
          if (!item.computer.frame?.delivery) computer.discard(item.computer);
          transfers.discard(id);
          completed.get(job.id)?.delete(id);
        }
    },
    onJobEnd(job) {
      invalidate(job.id);
      invalidated.delete(job.id);
      computerBlocked.delete(job.id);
    },
  });

  async function recheck(tx: Executor, op: Operation) {
    const device = await lockDevice(tx, op.row.deviceId, op.row.ownerId);
    const actor = await principal(tx, hub, op.source);
    if (
      !device ||
      !allowed(device, actor, op.operation) ||
      !open(op) ||
      op.row.scope !==
        immutable(
          op.source,
          actor,
          device,
          op.row.requestHash,
          op.row.toolCallId,
          op.computer?.scope.id,
        )
    )
      throw stale();
    if (
      op.grantId &&
      (await permission(tx, device, actor, op.operation, op.grantId))?.id !== op.grantId
    )
      throw stale();
    return device;
  }

  async function finish(
    op: Operation,
    status: DeviceStatus,
    reason?: string,
    reply?: CallReply,
    outcome?: DeviceOutcome,
  ) {
    if (!open(op)) return;
    const row = await db.transaction(async (tx) => {
      if (status === "succeeded") await recheck(tx, op);
      return transition(tx, op.row.id, op.row.status, status, {
        ...(status === "succeeded" && { checkTime: true, deadline: op.deadline }),
        changes: { endedAt: new Date(), reason: reason ?? null },
      });
    });
    if (!row || !open(op)) return cancel(op, "stale");
    op.row = row;
    if (op.computer && outcome) computer.advance(op.computer.scope, outcome);
    settle(op, reply ?? operationError(status, reason, op.sent ? op.operation.action : undefined));
  }

  async function receive(op: Operation, outcome: DeviceOutcome) {
    if (outcome.kind === "error")
      return finish(
        op,
        (op.computer || op.operation.action === "browser") &&
          (outcome.code === "denied" || outcome.code === "expired")
          ? outcome.code
          : "failed",
        outcome.code,
      );
    if (outcome.kind === "unknown") return finish(op, "unknown", "unconfirmed");
    if (op.operation.action === "computer") {
      const { step } = op.operation;
      if (step.kind === "observe" && outcome.kind === "computer-window")
        return finish(
          op,
          "succeeded",
          undefined,
          { content: JSON.stringify({ windowId: outcome.windowId }) },
          outcome,
        );
      if (step.kind === "screenshot" && outcome.kind === "computer-image") {
        const { mime, size, frameId, width, height, inputs } = outcome;
        const file = transfers.commit(op.row.id, COMPUTER_IMAGE_NAME[mime], size, outcome);
        return finish(
          op,
          "succeeded",
          undefined,
          {
            content: JSON.stringify({ frameId, width, height, inputs }),
            deviceFile: file,
          },
          outcome,
        );
      }
      if (step.kind !== "observe" && step.kind !== "screenshot" && outcome.kind === "ok")
        return finish(
          op,
          "succeeded",
          undefined,
          { content: "设备已发出获准的窗口操作。请重新核对窗口后再操作。" },
          outcome,
        );
      return finish(op, "unknown", "invalid");
    }
    if (outcome.kind === "file" && op.operation.action === "read") {
      const file = transfers.commit(op.row.id, posix.basename(op.operation.path), outcome.size);
      return finish(op, "succeeded", undefined, {
        content: "文件已获准传入本次工作环境",
        deviceFile: file,
      });
    }
    const content = presentOutcome(op.operation, outcome);
    if (content === undefined) return finish(op, "unknown", "invalid");
    await finish(op, "succeeded", undefined, { content });
  }

  // 决定和派发权由同一条条件更新取得。只有事务成功返回后才允许发送执行消息。
  async function decide(op: Operation, version: string, allow: boolean, memberId?: string) {
    if (!open(op) || op.row.status !== "waiting" || op.row.version !== version || !op.prepared)
      throw stale();
    const row = await db.transaction(async (tx) => {
      await recheck(tx, op);
      if (!identity.online(op.row.deviceId) || !hub.isOnline(op.source.machineId)) throw stale();
      return transition(tx, op.row.id, "waiting", allow ? "executing" : "denied", {
        version,
        checkTime: true,
        changes: {
          decidedAt: new Date(),
          decidedBy: memberId ?? op.row.ownerId,
          grantId: op.grantId ?? null,
          ...(!allow && { endedAt: new Date(), reason: "denied" }),
        },
      });
    });
    if (!row || !open(op)) throw stale();
    op.row = row;
    if (!allow) {
      identity.send(row.deviceId, { type: "device.cancel", operationId: row.id });
      settle(op, operationError("denied"));
      return;
    }
    const deadline = Math.min(
      Date.now() +
        (op.computer
          ? COMPUTER_EXECUTE_MS
          : op.operation.action === "browser"
            ? DEVICE_BROWSER_EXECUTE_MS
            : timeLimit),
      row.expiresAt.getTime(),
    );
    if (deadline <= Date.now()) return finish(op, "expired", "expired");
    op.deadline = deadline;
    const screenshot =
      op.operation.action === "computer" && op.operation.step.kind === "screenshot";
    const uploadToken =
      op.operation.action === "read" || screenshot
        ? transfers.reserve(row.id, row.jobId, deadline, screenshot)
        : undefined;
    op.sent = identity.send(row.deviceId, {
      ...instruction(op),
      type: "device.execute",
      fingerprint: op.prepared.fingerprint,
      deadline,
      ...(uploadToken && { uploadToken }),
    });
    if (!op.sent) return finish(op, "failed", "offline");
    announce(op);
    arm(op, deadline - Date.now());
  }

  async function onPrepared(op: Operation, reply: Extract<Reply, { type: "device.prepared" }>) {
    if (!reply.ok) return finish(op, "failed", reply.code);
    const version = digest([
      op.row.id,
      op.row.scope,
      reply.fingerprint,
      reply.target,
      op.row.expiresAt.getTime(),
    ]);
    const row = await db.transaction(async (tx) => {
      const device = await recheck(tx, op);
      const action = op.operation;
      const target =
        action.action === "computer"
          ? action.window
          : action.action === "browser"
            ? action.url
            : posix.join(
                device.policy.root,
                action.action === "disk"
                  ? "."
                  : action.action === "command" || action.action === "git"
                    ? action.cwd
                    : action.path,
              );
      if (reply.target !== target) throw stale();
      return transition(tx, op.row.id, "preparing", "waiting", {
        checkTime: true,
        changes: { version },
      });
    });
    if (!row || !open(op)) return cancel(op, "stale");
    op.row = row;
    op.prepared = reply;
    arm(op, op.row.expiresAt.getTime() - Date.now());
    if (op.grantId) return decide(op, version, true);
    if (!op.actor.person) return finish(op, "denied", "missing");
    announce(op);
  }

  // 任务结果在工作环境断线时短暂保留。恢复或领取前核对接收方及当前授权，不能凭旧回执绕过撤销。
  async function checkReceived(source: CallSource, row: OperationRow) {
    const actor = await principal(db, hub, source);
    const device = await activeDevice(db, row.deviceId);
    if (
      !device ||
      device.paused ||
      invalidated.has(source.jobId) ||
      row.scope !== immutable(source, actor, device, row.requestHash, row.toolCallId)
    )
      throw inaccessible();
    if (row.grantId) {
      const rule = (await listRules(db, { deviceId: device.id, botId: row.botId })).find(
        (item) => item.id === row.grantId,
      );
      if (
        !rule ||
        rule.revokedAt ||
        rule.expiresAt.getTime() <= Date.now() ||
        (await checkDestination(db, device, rule.body)) !== actor.machineId
      )
        throw inaccessible();
    }
    watch(source, row.toolCallId, "device");
    if (!completed.get(row.jobId)?.has(row.id)) throw inaccessible();
  }

  async function register(source: CallSource, input: Input) {
    const { jobId, callId } = source;
    if (!callId || invalidated.has(jobId)) throw inaccessible();
    const { deviceId, operation, toolCallId } = input;
    if (operation.action === "command" && !deviceCommand(operation))
      throw new AppError("invalid", "设备只支持已列出的诊断命令，程序和参数必须完整匹配");
    const requestHash = digest([deviceId, operation]);
    const actor = await principal(db, hub, source);
    const toolName = operation.action === "computer" ? "computer" : "device";
    let binding: Operation["computer"];
    let browserAccess: ComputerAccess | undefined;
    const result = await db
      .transaction(async (tx) => {
        watch(source, toolCallId, toolName);
        const device = await lockDevice(tx, deviceId);
        if (!device || device.revokedAt) throw inaccessible();
        const previous = await lookupOperations(tx, jobId, callId, toolCallId);
        const [prior] = previous;
        if (prior) {
          const live = active.get(prior.id);
          if (toolName === "computer" || prior.action === "computer") {
            // 同一连接重复送达的调用可等原步骤结束。新传输编号或已经结束的调用不能再领取结果。
            if (
              previous.length === 1 &&
              toolName === "computer" &&
              prior.action === "computer" &&
              prior.toolCallId === toolCallId &&
              prior.requestHash === requestHash &&
              live?.computer &&
              live.source.callId === callId &&
              open(live) &&
              prior.scope ===
                immutable(source, actor, device, requestHash, toolCallId, live.computer.scope.id)
            )
              return { prior };
            throw new AppError("conflict", "这次电脑操作已处理，请核对后发起新的申请");
          }
          if (
            previous.length !== 1 ||
            prior.requestHash !== requestHash ||
            prior.toolCallId !== toolCallId ||
            prior.scope !== immutable(source, actor, device, requestHash, toolCallId)
          )
            throw stale();
          if (!(await associateCall(tx, jobId, callId, prior.id))) throw stale();
          return { prior };
        }
        if (!allowed(device, actor, operation)) throw inaccessible();
        const grant = await permission(tx, device, actor, operation);
        if (!grant && actor.origin.kind === "routine") throw inaccessible();
        if (await unresolved(tx, jobId, requestHash)) throw operationError("unknown");
        let computerExpiresAt = Infinity;
        if (operation.action === "computer" || operation.action === "browser") {
          if (!identity.online(deviceId)) throw inaccessible();
          const access = computerAccessSchema.safeParse({
            ownerId: device.ownerId,
            memberId: actor.person?.id,
            memberName: actor.person?.name,
            botName: actor.botName,
            chatName: actor.chatName,
            model: actor.model,
          });
          if (!access.success) throw inaccessible();
          if (operation.action === "browser") {
            browserAccess = access.data;
          } else {
            const claim = computer.claim(source, deviceId, device.ownerId, operation, toolCallId);
            computerExpiresAt = claim.expiresAt;
            binding = { scope: claim.scope, access: access.data };
          }
        }
        const scope = immutable(source, actor, device, requestHash, toolCallId, binding?.scope.id);
        const row = await newOperation(tx, {
          id: randomUUID(),
          jobId,
          toolCallId,
          deviceId,
          ownerId: device.ownerId,
          botId: source.botId,
          ...(actor.origin.kind === "member"
            ? { memberId: actor.origin.memberId }
            : { routineId: actor.origin.routineId, via: actor.origin.via }),
          action: operation.action,
          requestHash,
          scope,
          deviceVersion: device.version,
          policyVersion: device.policy.version,
          ...(grant && { grantId: grant.id }),
          status: "preparing",
          // 自动批准时设备端的执行期限也必须受原授权限制，包括准备和文件上传时间。
          expiresAt: new Date(
            Math.min(
              Date.now() + expires,
              grant?.expiresAt.getTime() ?? Infinity,
              computerExpiresAt,
            ),
          ),
        });
        if (!row || !(await associateCall(tx, jobId, callId, row.id))) throw stale();
        return { row, device, grant };
      })
      .catch((error: unknown) => {
        if (binding) computer.discard(binding.scope);
        throw error;
      });
    if (result.prior) {
      const row = result.prior;
      const running = active.get(row.id);
      if (running) {
        source.signal?.addEventListener("abort", () => cancel(running, "interrupted"), {
          once: true,
        });
        return { response: running.response };
      }
      const done = completed.get(jobId)?.get(row.id);
      if (done) {
        if (!(done.result instanceof AppError)) await checkReceived(source, row);
        return { response: Promise.resolve(done.result) };
      }
      throw operationError(
        row.status === "succeeded" || !terminal.has(row.status) ? "unknown" : row.status,
        row.reason,
      );
    }

    const { row, device, grant } = result;
    let settleResult!: (value: CallResult) => void;
    const response = new Promise<CallResult>((resolve) => {
      settleResult = resolve;
    });
    const op: Operation = {
      source,
      actor,
      deviceName: device.name,
      row,
      operation,
      response,
      settle: settleResult,
      sent: false,
      ...(grant && { grantId: grant.id }),
      ...(binding && { computer: binding }),
      ...(browserAccess && { browserAccess }),
    };
    active.set(row.id, op);
    source.signal?.addEventListener(
      "abort",
      () => {
        if (op.finished && op.computer) computer.discard(op.computer.scope);
        else cancel(op, "interrupted");
      },
      { once: true },
    );
    if (!open(op) || !hub.isOnline(source.machineId)) cancel(op, "interrupted");
    else {
      announce(op);
      arm(op, Math.min(12_000, row.expiresAt.getTime() - Date.now()));
      if (!identity.send(device.id, instruction(op))) await finish(op, "failed", "offline");
    }
    return { response };
  }

  function requestFor(memberId: string, op: Operation): DeviceRequest | undefined {
    const { row, actor, prepared } = op;
    if (
      !prepared ||
      !actor.person ||
      row.ownerId !== memberId ||
      op.grantId ||
      row.status !== "waiting" ||
      row.expiresAt.getTime() <= Date.now() ||
      !open(op)
    )
      return;
    return presentRequest(row, actor, op.deviceName, prepared.target, op.operation);
  }

  function workInProgress(source: CallSource, toolCallId: string, tool: "device" | "computer") {
    const job = hub.job(source.jobId);
    return (
      job &&
      !invalidated.has(source.jobId) &&
      !source.signal?.aborted &&
      (tool !== "computer" ||
        (!computerBlocked.has(source.jobId) &&
          hub.acceptsWork(source.jobId) &&
          hub.isOnline(source.machineId))) &&
      job.parts.some(
        (part) =>
          part.kind === "tool" &&
          part.tool === tool &&
          part.id === toolCallId &&
          part.state === "running",
      )
    );
  }

  function watch(source: CallSource, toolCallId: string, tool: "device" | "computer") {
    if (workInProgress(source, toolCallId, tool)) return;
    // 迟到的重复调用只能看到原步骤的未知状态，不能再申请操作或取回内容。
    if (
      hub
        .job(source.jobId)
        ?.parts.some(
          (part) =>
            part.kind === "tool" &&
            part.tool === tool &&
            part.id === toolCallId &&
            part.device?.status === "unknown",
        )
    )
      throw operationError("unknown");
    throw inaccessible();
  }

  async function takeScreenshot(
    source: CallSource,
    row: OperationRow,
    scope: ComputerScope,
    imageDigest: string,
  ) {
    const { jobId } = source;
    watch(source, row.toolCallId, "computer");
    const actor = await principal(db, hub, source);
    const device = await activeDevice(db, row.deviceId);
    if (
      !device ||
      !identity.online(device.id) ||
      !allowed(device, actor, {
        action: "computer",
        appId: scope.appId,
        window: scope.window,
        step: { kind: "observe" },
      }) ||
      row.scope !== immutable(source, actor, device, row.requestHash, row.toolCallId, scope.id) ||
      !completed.get(jobId)?.has(row.id)
    )
      throw inaccessible();
    watch(source, row.toolCallId, "computer");
    return computer.deliver(scope, imageDigest, () => transfers.takeScreenshot(row.id, jobId));
  }

  return {
    identity,
    transfers,
    grants,
    grantsRevoked,
    async file(jobId: string, id: string) {
      const job = hub.job(jobId);
      const item = completed.get(jobId)?.get(id);
      if (!job || !item || item.row.status !== "succeeded")
        throw new AppError("not-found", "没有可用的设备文件");
      const source = {
        jobId,
        machineId: job.machineId,
        botId: job.botId,
        sessionId: job.sessionId,
      };
      if (item.computer && !(item.result instanceof AppError) && item.result.deviceFile)
        return takeScreenshot(source, item.row, item.computer, item.result.deviceFile.digest);
      if (item.row.action !== "read") throw new AppError("not-found", "没有可用的设备文件");
      await checkReceived(source, item.row);
      return transfers.get(id, jobId);
    },
    /** 模型转发前同步核对同一个任务、工具调用和已领取的图片摘要。通过后不能再投递。 */
    claimComputerImage(
      jobId: string,
      toolCallId: string,
      imageDigest: string,
      mime: string,
    ): boolean {
      const job = hub.job(jobId);
      if (
        !job ||
        !hub.acceptsWork(jobId) ||
        !hub.isOnline(job.machineId) ||
        invalidated.has(jobId) ||
        computerBlocked.has(jobId) ||
        !job.parts.some(
          (part) =>
            part.kind === "tool" &&
            part.tool === "computer" &&
            part.id === toolCallId &&
            part.state !== "error" &&
            part.device?.status === "succeeded",
        )
      )
        return false;
      return computer.claimImage(jobId, toolCallId, imageDigest, mime, identity.online);
    },
    async call(source: CallSource, input: CallArgs["device"]): Promise<CallReply> {
      const toolName = (
        input.action === "list"
          ? input.capability === "computer"
          : input.operation.action === "computer"
      )
        ? "computer"
        : "device";
      watch(source, input.toolCallId, toolName);
      if (input.action === "list") {
        const actor = await principal(db, hub, source);
        const content = await choices(db, actor, identity.online, input.capability);
        watch(source, input.toolCallId, toolName);
        return { content };
      }
      const { response } = await queue(byJob, source.jobId, () => register(source, input));
      const result = await response;
      if (result instanceof AppError) throw result;
      watch(source, input.toolCallId, toolName);
      return result;
    },
    pending(memberId: string) {
      return [...active.values()].flatMap((op) => {
        const request = requestFor(memberId, op);
        return request ? [request] : [];
      });
    },
    request(memberId: string, id: string) {
      const op = active.get(id);
      const request = op && requestFor(memberId, op);
      if (!request) throw hidden();
      return request;
    },
    async decision(
      memberId: string,
      id: string,
      body: ApiBody<"POST /api/device-requests/:id/decision">,
    ) {
      const op = active.get(id);
      if (!op || op.row.ownerId !== memberId || op.grantId || !op.actor.person) throw hidden();
      await queue(operations, id, async () => {
        if (op.row.version !== body.version || op.row.status !== "waiting") throw stale();
        try {
          await decide(op, body.version, body.decision === "allow", memberId);
        } catch (error) {
          cancel(op, "stale");
          throw error;
        }
      });
    },
    async records(memberId: string, deviceId: string) {
      const device = await activeDevice(db, deviceId);
      if (!device || device.ownerId !== memberId) throw hidden();
      return (await history(db, deviceId, memberId)).map(presentRecord);
    },
    invalidate,
    /** 插话送出前收回当前任务的全部电脑权限。 */
    invalidateComputer,
    routineChanged(id: string) {
      revokeMatching((row) => row.routineId === id, "changed");
    },
    removeMember(memberId: string) {
      revokeMatching((row) => row.memberId === memberId || row.ownerId === memberId, "removed");
      computer.clear((scope) => scope.ownerId === memberId);
      identity.disconnectOwner(memberId);
    },
    async recover() {
      await closeAbandoned(db);
    },
    async shutdown() {
      computer.clear(() => true);
      for (const op of active.values()) cancel(op, "restart");
      await Promise.all(byJob.values());
      for (const op of active.values()) cancel(op, "restart");
      await Promise.all(operations.values());
    },
  };
}

/** 设备操作服务。设备身份、传输和审批只在同一应用实例内共享。 */
export type DeviceOperations = ReturnType<typeof createDeviceOperations>;
