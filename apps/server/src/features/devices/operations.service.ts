/**
 * 把一次工作环境调用关联到一个持久化设备操作。每次异步等待回来都重新检查操作是否还活跃；
 * 撤权先在内存中取消再异步收尾，数据库条件更新负责并发决定及单次派发。
 * 设备断开后只查询已派发操作，永远不会再次发送执行指令。
 */
import { createHash, randomUUID } from "node:crypto";
import { posix } from "node:path";
import { deviceCommand } from "@minibot/protocol";
import type {
  CallArgs,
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
  sent: boolean;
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
  const completed = new Map<string, Map<string, { row: OperationRow; result: CallResult }>>();
  const transfers = createTransfers();
  const invalidated = new Set<string>();
  const operations = new Map<string, Promise<unknown>>();
  const byJob = new Map<string, Promise<unknown>>();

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
      for (const op of active.values()) {
        if (op.row.deviceId !== deviceId) continue;
        if (op.sent) op.disconnected = true;
        else cancel(op, "offline");
      }
    },
    onConnect(deviceId) {
      refresh(deviceId);
      for (const op of active.values())
        if (op.row.deviceId === deviceId && op.sent && op.disconnected && !op.cancelled)
          identity.send(deviceId, {
            type: "device.query",
            operationId: op.row.id,
            scope: op.row.scope,
          });
    },
    onPolicy(deviceId) {
      revokeMatching((row) => row.deviceId === deviceId, "policy");
      refresh(deviceId);
    },
    onMessage(deviceId, message) {
      const op = active.get(message.operationId);
      if (!op || op.row.deviceId !== deviceId || op.cancelled) return;
      void queue(operations, message.operationId, async () => {
        if (!open(op)) return;
        if (message.type === "device.prepared" && op.row.status === "preparing")
          await onPrepared(op, message);
        else if (message.type === "device.result" && op.row.status === "executing" && op.sent)
          await receive(op, message.outcome);
      }).catch(() => cancel(op, "invalid"));
    },
  });

  const grants = createDeviceGrants(db, events, identity.online, (id) => {
    revokeMatching((row) => row.grantId === id, "revoked");
  });

  function open(op: Operation) {
    return (
      !op.cancelled &&
      !op.finished &&
      !op.source.signal?.aborted &&
      !invalidated.has(op.row.jobId) &&
      !!hub.job(op.row.jobId)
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
        (p) => p.kind === "tool" && p.tool === "device" && p.id === toolCallId,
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
    if (result instanceof AppError) transfers.discard(op.row.id);
    const key = op.row.jobId;
    if (hub.job(key) && !invalidated.has(key)) {
      const map =
        completed.get(key) ?? new Map<string, { row: OperationRow; result: CallResult }>();
      map.set(op.row.id, { row: op.row, result });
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
    for (const op of active.values()) if (op.row.jobId === jobId) cancel(op, "interrupted");
    completed.delete(jobId);
    transfers.end(jobId);
  }

  hub.listen({
    onStopping(job) {
      invalidate(job.id);
    },
    onDisconnect(machineId) {
      for (const op of active.values())
        if (op.source.machineId === machineId && !op.sent) cancel(op, "offline");
    },
    onJobEnd(job) {
      invalidate(job.id);
      invalidated.delete(job.id);
    },
  });

  async function recheck(tx: Executor, op: Operation) {
    const device = await lockDevice(tx, op.row.deviceId, op.row.ownerId);
    const actor = await principal(tx, hub, op.source);
    if (
      !device ||
      !allowed(device, actor, op.operation) ||
      !open(op) ||
      op.row.scope !== immutable(op.source, actor, device, op.row.requestHash, op.row.toolCallId)
    )
      throw stale();
    if (
      op.grantId &&
      (await permission(tx, device, actor, op.operation, op.grantId))?.id !== op.grantId
    )
      throw stale();
    return device;
  }

  async function finish(op: Operation, status: DeviceStatus, reason?: string, reply?: CallReply) {
    if (!open(op)) return;
    const row = await db.transaction(async (tx) => {
      if (status === "succeeded") await recheck(tx, op);
      return transition(tx, op.row.id, op.row.status, status, {
        changes: { endedAt: new Date(), reason: reason ?? null },
      });
    });
    if (!row || !open(op)) return cancel(op, "stale");
    op.row = row;
    settle(op, reply ?? operationError(status, reason));
  }

  async function receive(op: Operation, outcome: DeviceOutcome) {
    if (outcome.kind === "error") return finish(op, "failed", outcome.code);
    if (outcome.kind === "unknown") return finish(op, "unknown", "unconfirmed");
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
    const deadline = Math.min(Date.now() + timeLimit, row.expiresAt.getTime());
    if (deadline <= Date.now()) return finish(op, "expired", "expired");
    const uploadToken =
      op.operation.action === "read" ? transfers.reserve(row.id, row.jobId, deadline) : undefined;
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
      const path =
        op.operation.action === "disk"
          ? "."
          : op.operation.action === "command"
            ? op.operation.cwd
            : op.operation.path;
      if (reply.target !== posix.join(device.policy.root, path)) throw stale();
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
    watch(source, row.toolCallId);
    if (!completed.get(row.jobId)?.has(row.id)) throw inaccessible();
  }

  async function register(source: CallSource, input: Input) {
    const { jobId, callId } = source;
    if (!callId || invalidated.has(jobId)) throw inaccessible();
    const { deviceId, operation, toolCallId } = input;
    if (operation.action === "command" && !deviceCommand(operation))
      throw new AppError("invalid", "设备只支持 df -h .、uname -m 和 true，参数必须完整匹配");
    const requestHash = digest([deviceId, operation]);
    const actor = await principal(db, hub, source);
    const result = await db.transaction(async (tx) => {
      const device = await lockDevice(tx, deviceId);
      if (!device || device.revokedAt) throw inaccessible();
      const previous = await lookupOperations(tx, jobId, callId, toolCallId);
      const [prior] = previous;
      if (prior) {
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
      const scope = immutable(source, actor, device, requestHash, toolCallId);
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
        expiresAt: new Date(Math.min(Date.now() + expires, grant?.expiresAt.getTime() ?? Infinity)),
      });
      if (!row || !(await associateCall(tx, jobId, callId, row.id))) throw stale();
      return { row, device, grant };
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
    };
    active.set(row.id, op);
    source.signal?.addEventListener("abort", () => cancel(op, "interrupted"), { once: true });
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

  function watch(source: CallSource, toolCallId: string) {
    const job = hub.job(source.jobId);
    if (
      !job ||
      invalidated.has(source.jobId) ||
      source.signal?.aborted ||
      !job.parts.some(
        (part) => part.kind === "tool" && part.tool === "device" && part.id === toolCallId,
      )
    )
      throw inaccessible();
  }

  return {
    identity,
    transfers,
    grants,
    async file(jobId: string, id: string) {
      const job = hub.job(jobId);
      const item = completed.get(jobId)?.get(id);
      if (!job || !item || item.row.status !== "succeeded" || item.row.action !== "read")
        throw new AppError("not-found", "没有可用的设备文件");
      await checkReceived(
        { jobId, machineId: job.machineId, botId: job.botId, sessionId: job.sessionId },
        item.row,
      );
      return transfers.get(id, jobId);
    },
    async call(source: CallSource, input: CallArgs["device"]): Promise<CallReply> {
      watch(source, input.toolCallId);
      if (input.action === "list") {
        const actor = await principal(db, hub, source);
        const content = await choices(db, actor, identity.online);
        watch(source, input.toolCallId);
        return { content };
      }
      const { response } = await queue(byJob, source.jobId, () => register(source, input));
      const result = await response;
      if (result instanceof AppError) throw result;
      watch(source, input.toolCallId);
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
    routineChanged(id: string) {
      revokeMatching((row) => row.routineId === id, "changed");
    },
    removeMember(memberId: string) {
      revokeMatching((row) => row.memberId === memberId || row.ownerId === memberId, "removed");
      identity.disconnectOwner(memberId);
    },
    async recover() {
      await closeAbandoned(db);
    },
    async shutdown() {
      for (const op of active.values()) cancel(op, "restart");
      await Promise.all(byJob.values());
      for (const op of active.values()) cancel(op, "restart");
      await Promise.all(operations.values());
    },
  };
}

/** 设备操作服务。设备身份、传输和审批只在同一应用实例内共享。 */
export type DeviceOperations = ReturnType<typeof createDeviceOperations>;
