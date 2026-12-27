/**
 * 设备操作及授权的读写。操作、工具调用和传输编号分别索引，保留到任务结束后。
 * 竞争的批准、拒绝、超时只能有一个改变同一状态。授权期间只查询可信任务及当前成员关系。
 */
import type { DeviceStatus } from "@minibot/protocol/api";
import { and, desc, eq, gt, inArray, isNull, ne, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  deviceCalls,
  deviceGrants,
  deviceOperations,
  devices,
  machines,
  messages,
  runs,
  settings,
} from "#core/db/schema/index.ts";

/** 一个持久化的操作，不包含原始参数或文件。 */
export type OperationRow = typeof deviceOperations.$inferSelect;
/** 授权内容只给所有者查询。 */
export type GrantRow = typeof deviceGrants.$inferSelect;

/** 当前任务的执行来源和工作区。已结束任务、待确认的旧工作环境和移除的身份均不通过。 */
export async function currentRun(db: Executor, jobId: string) {
  const [run] = await db
    .select({
      machineId: machines.id,
      machineName: machines.name,
      botId: bots.id,
      botName: bots.name,
      chatId: runs.channelId,
      sessionId: runs.sessionId,
      model: runs.modelRef,
      origin: runs.origin,
    })
    .from(runs)
    .innerJoin(bots, and(eq(bots.id, runs.botId), eq(bots.id, runs.workspaceId)))
    .innerJoin(
      machines,
      and(
        eq(machines.id, runs.machineId),
        eq(machines.id, bots.machineId),
        eq(machines.workspace, true),
      ),
    )
    .where(and(eq(runs.id, jobId), eq(runs.status, "running")));
  return run;
}

/** 签发授权时先锁定接收方，再核对当前范围。否则更换模型或移出群聊的事务可能漏撤并发插入的旧授权。 */
export async function lockGrantDestination(tx: Executor, botId: string, chatId: string) {
  await tx.select({ id: settings.id }).from(settings).for("share");
  await tx.select({ id: bots.id }).from(bots).where(eq(bots.id, botId)).for("share");
  await tx.select({ id: channels.id }).from(channels).where(eq(channels.id, chatId)).for("share");
}

/** 只返回实际登记的工作环境及当前选定的模型。 */
export async function grantDestination(db: Executor, botId: string) {
  const [row] = await db
    .select({
      machineId: machines.id,
      model: sql<string | null>`coalesce(${bots.model},${settings.defaultModel})`,
    })
    .from(bots)
    .innerJoin(machines, and(eq(machines.id, bots.machineId), eq(machines.workspace, true)))
    .crossJoin(settings)
    .where(eq(bots.id, botId));
  return row;
}

/** 读取未解绑的设备。调用方须检查所有者或共享权限。 */
export async function activeDevice(db: Executor, id: string) {
  const [row] = await db
    .select()
    .from(devices)
    .where(and(eq(devices.id, id), isNull(devices.revokedAt)));
  return row;
}

/** 列出指定设备或例行任务的授权，不展开其中的路径。 */
export function listRules(
  db: Executor,
  filter: { deviceId?: string; routineId?: string; botId?: string },
) {
  return db
    .select()
    .from(deviceGrants)
    .where(
      and(
        filter.deviceId !== undefined ? eq(deviceGrants.deviceId, filter.deviceId) : undefined,
        filter.routineId !== undefined ? eq(deviceGrants.routineId, filter.routineId) : undefined,
        filter.botId !== undefined ? eq(deviceGrants.botId, filter.botId) : undefined,
      ),
    )
    .orderBy(desc(deviceGrants.createdAt));
}

/** 在设备行锁保护下写入所有者确认的范围。 */
export async function issueGrant(db: Executor, input: typeof deviceGrants.$inferInsert) {
  const [row] = await db.insert(deviceGrants).values(input).returning();
  return row!;
}

/** 撤销仅限该设备的规则，重复撤销仍返回同一条记录。 */
export async function withdrawGrant(db: Executor, deviceId: string, id: string) {
  const [row] = await db
    .update(deviceGrants)
    .set({ revokedAt: new Date() })
    .where(and(eq(deviceGrants.deviceId, deviceId), eq(deviceGrants.id, id)))
    .returning();
  return row;
}

/** 同一任务的传输编号和模型工具编号都能定位同一个操作。两者冲突时由调用方拒绝。 */
export async function lookupOperations(
  db: Executor,
  jobId: string,
  callId: string,
  toolCallId: string,
) {
  const alias = db
    .select({ id: deviceCalls.operationId })
    .from(deviceCalls)
    .where(and(eq(deviceCalls.jobId, jobId), eq(deviceCalls.callId, callId)));
  return db
    .select()
    .from(deviceOperations)
    .where(
      and(
        eq(deviceOperations.jobId, jobId),
        or(eq(deviceOperations.toolCallId, toolCallId), inArray(deviceOperations.id, alias)),
      ),
    );
}

/** 新工具编号不能自动补做同一任务中未核实的操作。 */
export async function unresolved(db: Executor, jobId: string, hash: string) {
  const [row] = await db
    .select({ id: deviceOperations.id })
    .from(deviceOperations)
    .where(
      and(
        eq(deviceOperations.jobId, jobId),
        eq(deviceOperations.requestHash, hash),
        inArray(deviceOperations.status, ["unknown", "executing"]),
      ),
    )
    .limit(1);
  return row !== undefined;
}

/** 创建操作后才允许发预检。唯一约束冲突时不再创建第二条。 */
export async function newOperation(db: Executor, record: typeof deviceOperations.$inferInsert) {
  const [row] = await db.insert(deviceOperations).values(record).onConflictDoNothing().returning();
  return row;
}

/** 登记新的传输编号。已有编号需要核对是否属于同一操作。 */
export async function associateCall(
  db: Executor,
  jobId: string,
  callId: string,
  operationId: string,
) {
  const [row] = await db
    .insert(deviceCalls)
    .values({ jobId, callId, operationId })
    .onConflictDoUpdate({
      target: [deviceCalls.jobId, deviceCalls.callId],
      set: { operationId },
      setWhere: eq(deviceCalls.operationId, operationId),
    })
    .returning();
  return !!row;
}

/** 只有匹配原状态、版本且未结束的操作可以推进。允许或拒绝时按数据库时间核对最后期限。 */
export async function transition(
  db: Executor,
  id: string,
  expected: DeviceStatus,
  next: DeviceStatus,
  options: {
    version?: string;
    checkTime?: boolean;
    deadline?: number;
    changes?: Partial<
      Pick<OperationRow, "version" | "decidedBy" | "decidedAt" | "grantId" | "reason" | "endedAt">
    >;
  } = {},
) {
  const [row] = await db
    .update(deviceOperations)
    .set({ ...options.changes, status: next })
    .where(
      and(
        eq(deviceOperations.id, id),
        eq(deviceOperations.status, expected),
        isNull(deviceOperations.endedAt),
        options.version ? eq(deviceOperations.version, options.version) : undefined,
        options.checkTime ? gt(deviceOperations.expiresAt, sql`clock_timestamp()`) : undefined,
        options.deadline !== undefined
          ? sql`clock_timestamp() < ${new Date(options.deadline).toISOString()}::timestamptz`
          : undefined,
      ),
    )
    .returning();
  return row;
}

/** 任务已停止、超时或设备断开时终止等待。派发后失去回执只能标记结果未知。 */
export async function interruptOperation(db: Executor, id: string, reason: string, sent: boolean) {
  const [row] = await db
    .update(deviceOperations)
    .set({
      status: sql`case when ${sent} and ${deviceOperations.status}='executing' then 'unknown' when ${deviceOperations.expiresAt}<=clock_timestamp() then 'expired' else 'cancelled' end`,
      endedAt: new Date(),
      reason,
    })
    .where(and(eq(deviceOperations.id, id), isNull(deviceOperations.endedAt)))
    .returning();
  return row;
}

/** 重启前没有完成的请求不恢复执行，任何持有旧版本的浏览器都不能批准。 */
export async function closeAbandoned(db: Executor) {
  await db
    .update(deviceOperations)
    .set({
      status: sql`case when ${deviceOperations.status}='executing' then 'unknown' else 'cancelled' end`,
      endedAt: new Date(),
      reason: "restart",
    })
    .where(isNull(deviceOperations.endedAt));
}

/** 操作记录由设备所有者查看，按新到旧返回最近一百条。 */
export function history(db: Executor, deviceId: string, ownerId: string) {
  return db
    .select()
    .from(deviceOperations)
    .where(and(eq(deviceOperations.deviceId, deviceId), eq(deviceOperations.ownerId, ownerId)))
    .orderBy(desc(deviceOperations.createdAt))
    .limit(100);
}

/** 每个触发方式最近一次尝试的结果。设备标识只用于内部关联。 */
export function routineAttempts(db: Executor, botId: string) {
  const op = deviceOperations;
  return db
    .selectDistinctOn([op.routineId, op.via, op.deviceId], {
      routineId: op.routineId,
      deviceId: op.deviceId,
      via: op.via,
      status: op.status,
      reason: op.reason,
    })
    .from(op)
    .where(and(eq(op.botId, botId), sql`${op.routineId} is not null`, ne(op.status, "preparing")))
    .orderBy(op.routineId, op.via, op.deviceId, desc(op.createdAt));
}

/** 没有可用设备时不会创建操作。从当前版本的历史中识别查过设备的触发方式，不保存猜测的目标。 */
export function routineUses(db: Executor, botId: string) {
  return db
    .selectDistinct({ origin: runs.origin })
    .from(runs)
    .innerJoin(messages, eq(runs.id, messages.runId))
    .where(
      and(
        eq(runs.botId, botId),
        sql`${runs.origin}->>'kind' = 'routine'`,
        sql`${messages.parts} @> '[{"kind":"tool","tool":"device"}]'::jsonb`,
      ),
    );
}

/** 同一事务内更新接收范围并撤权。返回本次撤销的授权编号，提交后才可通知仍在执行的设备。 */
export async function revokeDestinations(
  tx: Executor,
  scope:
    | { botId: string }
    | { machineId: string }
    | { defaults: true }
    | { chatId: string; allowed: string[] }
    | { provider: string },
) {
  const grant = deviceGrants;
  const byScope =
    "botId" in scope
      ? eq(grant.botId, scope.botId)
      : "machineId" in scope
        ? eq(grant.machineId, scope.machineId)
        : "defaults" in scope
          ? inArray(grant.botId, tx.select({ id: bots.id }).from(bots).where(isNull(bots.model)))
          : "provider" in scope
            ? sql`starts_with(${grant.body}->>'model',${scope.provider + "/"})`
            : and(
                eq(grant.chatId, scope.chatId),
                sql`not (${inArray(grant.botId, scope.allowed)})`,
              );
  const rows = await tx
    .update(grant)
    .set({ revokedAt: new Date() })
    .where(and(isNull(grant.revokedAt), byScope))
    .returning({ id: grant.id });
  return rows.map((row) => row.id);
}

/** 仅对有有效定时授权的一次性任务延迟删除，保留执行中的身份和撤权入口。 */
export async function usesScheduledGrant(db: Executor, routineId: string) {
  const [row] = await db
    .select({ id: deviceGrants.id })
    .from(deviceGrants)
    .where(
      and(
        eq(deviceGrants.routineId, routineId),
        isNull(deviceGrants.revokedAt),
        gt(deviceGrants.expiresAt, sql`clock_timestamp()`),
        sql`${deviceGrants.body}->>'via'='schedule'`,
      ),
    )
    .limit(1);
  return !!row;
}

/** 操作比对话更早提交。重启时按原顺序补齐尚未写入消息的公开状态。 */
export function interruptedOperations(db: Executor, jobId: string) {
  const op = deviceOperations;
  return db
    .select({ id: op.id, toolCallId: op.toolCallId, action: op.action, status: op.status })
    .from(op)
    .where(eq(op.jobId, jobId))
    .orderBy(op.createdAt);
}
