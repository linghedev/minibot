/**
 * 从正在执行的任务和数据库恢复设备请求的来源。会话编号、聊天历史、模型参数和转交的任务均不能充当成员身份。
 * 审批和领取结果时用同一组条件重新核对，拒绝后不说明个人设备是否存在。
 */
import { type DeviceAction, type DeviceCapability, withinTaskDevices } from "@minibot/protocol";
import type { DeviceGrantBody } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { CallSource, Hub } from "#core/hub/hub.ts";
import { findChat } from "#features/chats/chats.repository.ts";
import { chatAllowsBot } from "#features/chats/chats.service.ts";
import { findRoutine } from "#features/routines/routines.repository.ts";
import { availableCapabilities } from "./capabilities.ts";
import { findOwner, listVisibleDevices, type DeviceRow } from "./identity.repository.ts";
import {
  activeDevice,
  currentRun,
  grantDestination,
  listRules,
  type GrantRow,
} from "./operations.repository.ts";

/** 设备不可见、权限不足或请求角色不符时使用同一错误。 */
export const inaccessible = () =>
  new AppError("conflict", "没有本次可请求的设备或权限。请确认设备和范围，或请成员直接上传附件。");

/** 服务端派发及当前身份确定的主体。只有个人发起的请求可以进入一次性审批。 */
export type Principal = Awaited<ReturnType<typeof principal>>;

/** 已删除、被停止、上下文来源变化或超过接收范围时拒绝。 */
export async function principal(db: Executor, hub: Hub, source: CallSource) {
  const run = await currentRun(db, source.jobId);
  if (
    !run ||
    !run.model ||
    run.sessionId !== source.sessionId ||
    run.machineId !== source.machineId ||
    run.botId !== source.botId
  )
    throw inaccessible();
  const { origin } = run;
  if (!origin || (origin.kind !== "member" && origin.kind !== "routine")) throw inaccessible();
  const chat = await findChat(db, run.chatId);
  if (!chat || !chatAllowsBot(chat, run.botId)) throw inaccessible();
  const person = origin.kind === "member" ? await findOwner(db, origin.memberId) : undefined;
  if (origin.kind === "member" && !person) throw inaccessible();
  if (origin.kind === "routine") {
    const routine = await findRoutine(db, origin.routineId);
    if (
      !routine ||
      routine.botId !== run.botId ||
      routine.revision !== origin.revision ||
      routine.channelId !== run.chatId
    )
      throw inaccessible();
  }
  const job = hub.job(source.jobId);
  if (
    !job ||
    !hub.acceptsWork(source.jobId) ||
    job.botId !== run.botId ||
    job.machineId !== run.machineId ||
    job.sessionId !== run.sessionId ||
    source.signal?.aborted
  )
    throw inaccessible();
  return {
    ...run,
    origin,
    person,
    direct: chat.botId === run.botId,
    chatName: chat.name ?? run.botName,
    model: run.model,
  };
}

function inScope(device: DeviceRow, actor: Principal, capability: DeviceCapability): boolean {
  return (
    actor.origin.kind !== "member" ||
    withinTaskDevices(actor.origin.deviceTargets, device.id, capability)
  );
}

/** 判断设备的可见性。本机和网页批准的能力要同时满足。 */
export function allowed(device: DeviceRow, actor: Principal, action: DeviceAction) {
  if (device.revokedAt || !inScope(device, actor, action.action)) return false;
  if (actor.origin.kind === "routine")
    return (
      (action.action === "read" || action.action === "disk") &&
      !device.paused &&
      device.enabled.includes(action.action) &&
      device.policy.capabilities.includes(action.action)
    );
  if (!availableCapabilities(device, actor.origin.memberId, actor.direct).includes(action.action))
    return false;
  if (action.action === "computer")
    return device.policy.computerApps?.includes(action.appId) === true;
  if (action.action === "browser")
    return device.policy.browserSites?.includes(new URL(action.url).origin) === true;
  return true;
}

/** 检验持续权限的接收方与触发身份，规则有效时返回对应工作环境。 */
export async function checkDestination(db: Executor, device: DeviceRow, body: DeviceGrantBody) {
  const action =
    body.kind === "routine" ? body.operation.action : body.kind === "browser" ? "browser" : "read";
  if (
    device.paused ||
    device.revokedAt ||
    !device.enabled.includes(action) ||
    !device.policy.capabilities.includes(action) ||
    device.version !== body.version ||
    body.expiresAt <= Date.now()
  )
    return;
  const chat = await findChat(db, body.chatId);
  if (!chat || !chatAllowsBot(chat, body.botId)) return;
  if (body.kind === "browser") {
    if (
      device.os !== "darwin" ||
      body.memberId !== device.ownerId ||
      chat.botId !== body.botId ||
      !device.policy.browserSites?.includes(body.site)
    )
      return;
  } else if (body.kind === "member") {
    if (body.memberId !== device.ownerId && !device.shared) return;
    if (!(await findOwner(db, body.memberId))) return;
  } else {
    const routine = await findRoutine(db, body.routineId);
    if (
      !routine ||
      routine.revision !== body.revision ||
      routine.botId !== body.botId ||
      routine.channelId !== body.chatId
    )
      return;
    if (body.via === "webhook" && !routine.webhookToken) return;
    if (body.via === "schedule" && !routine.cron && !routine.onceAt) return;
  }
  const destination = await grantDestination(db, body.botId);
  if (destination?.model === body.model && destination.machineId === body.machineId)
    return destination.machineId;
}

function matches(grant: GrantRow, device: DeviceRow, actor: Principal, operation?: DeviceAction) {
  const { body } = grant;
  if (
    grant.revokedAt ||
    grant.expiresAt.getTime() <= Date.now() ||
    device.version !== body.version ||
    device.id !== grant.deviceId ||
    body.botId !== actor.botId ||
    body.chatId !== actor.chatId ||
    grant.machineId !== actor.machineId ||
    body.model !== actor.model
  )
    return false;
  if (body.kind === "browser") {
    return (
      actor.direct &&
      actor.origin.kind === "member" &&
      body.memberId === actor.origin.memberId &&
      body.memberId === device.ownerId &&
      operation?.action === "browser" &&
      new URL(operation.url).origin === body.site
    );
  }
  if (body.kind === "member") {
    return (
      actor.origin.kind === "member" &&
      body.memberId === actor.origin.memberId &&
      operation?.action === "read" &&
      (body.directory === "." || operation.path.startsWith(body.directory + "/"))
    );
  }
  const via = actor.origin;
  if (
    via.kind !== "routine" ||
    body.routineId !== via.routineId ||
    body.revision !== via.revision ||
    body.via !== via.via
  )
    return false;
  return (
    !operation ||
    (operation.action === "disk"
      ? body.operation.action === "disk"
      : operation.action === "read" &&
        body.operation.action === "read" &&
        operation.path === body.operation.path)
  );
}

/** 读取只读授权时需要精确匹配身份、位置与结果去向。写、删和命令不会匹配任何规则。 */
export async function permission(
  db: Executor,
  device: DeviceRow,
  actor: Principal,
  operation: DeviceAction,
  grantId?: string,
) {
  if (!allowed(device, actor, operation)) throw inaccessible();
  if (operation.action === "computer") return;
  const rules = await listRules(db, { deviceId: device.id, botId: actor.botId });
  const rule = rules.find(
    (row) => (!grantId || row.id === grantId) && matches(row, device, actor, operation),
  );
  if (rule && (await checkDestination(db, device, rule.body)) === actor.machineId) return rule;
}

/** 模型只看到本次可以请求的名称、标识、在线状态和精简能力。例行任务看不到未经授权的设备。 */
export async function choices(
  db: Executor,
  actor: Principal,
  online: (id: string) => boolean,
  capability?: "computer",
) {
  if (capability === "computer") {
    if (!actor.direct || actor.origin.kind !== "member") throw inaccessible();
    const devices = await listVisibleDevices(db, actor.origin.memberId);
    return JSON.stringify(
      devices.flatMap((device) =>
        inScope(device, actor, "computer") &&
        online(device.id) &&
        actor.person &&
        availableCapabilities(device, actor.person.id, true).includes("computer") &&
        device.policy.computerApps?.length
          ? [{ id: device.id, name: device.name, apps: device.policy.computerApps }]
          : [],
      ),
    );
  }
  const candidates = new Map<
    string,
    {
      id: string;
      name: string;
      online: boolean;
      capabilities: string[];
      browserSites?: string[] | undefined;
    }
  >();
  if (actor.origin.kind === "member") {
    for (const device of await listVisibleDevices(db, actor.origin.memberId)) {
      const capabilities = availableCapabilities(
        device,
        actor.origin.memberId,
        actor.direct,
      ).filter((value) => value !== "computer" && inScope(device, actor, value));
      if (!capabilities.length) continue;
      candidates.set(device.id, {
        id: device.id,
        name: device.name,
        online: online(device.id),
        capabilities,
        ...(capabilities.includes("browser") && { browserSites: device.policy.browserSites }),
      });
    }
  } else {
    for (const row of await listRules(db, { routineId: actor.origin.routineId })) {
      const device = await activeDevice(db, row.deviceId);
      if (
        !device ||
        row.body.kind !== "routine" ||
        !matches(row, device, actor) ||
        !(await checkDestination(db, device, row.body))
      )
        continue;
      const item = candidates.get(device.id) ?? {
        id: device.id,
        name: device.name,
        online: online(device.id),
        capabilities: [] as string[],
      };
      if (!item.capabilities.includes(row.body.operation.action))
        item.capabilities.push(row.body.operation.action);
      candidates.set(device.id, item);
    }
  }
  return JSON.stringify([...candidates.values()]);
}
