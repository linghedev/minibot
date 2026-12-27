/**
 * 机器的数据库查询：`machines` 表，加上 runner 报上来的 Bot 记忆写回 `bots` 表、机器列表里每台机器最近的一次任务（`runs` 表）。
 * 本功能的 `machines.service.ts`（列表、改名、移除）、`machine-auth.service.ts`（握手鉴权、新机器登记）、
 * `persist.service.ts`（runner 上报的内容落库）共用。
 */
import type { RunStatus } from "@minibot/protocol/api";
import { and, asc, desc, eq, isNotNull, ne, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { bots, machines, runs } from "#core/db/schema/index.ts";

/** `machines` 表的一行。 */
export type MachineRow = typeof machines.$inferSelect;

/** 新机器加入时写的列；没写的用表的默认值。 */
export type NewMachine = Omit<typeof machines.$inferInsert, "createdAt">;

/** 一台机器上最近开始的一次任务：数据库里的状态（不会是 `lost`）和开始的时间。 */
export type LastRun = { machineId: string; status: Exclude<RunStatus, "lost">; startedAt: Date };

/** 全部机器：主机排第一，其余按加入的先后（同一时刻按 id）。 */
export async function listMachines(db: Executor): Promise<MachineRow[]> {
  return db
    .select()
    .from(machines)
    .orderBy(desc(machines.isHost), asc(machines.createdAt), asc(machines.id));
}

/** 每台机器上最近开始的一次任务，一台一行。还没有过任务的机器没有。 */
export async function lastRuns(db: Executor): Promise<LastRun[]> {
  const rows = await db
    .selectDistinctOn([runs.machineId], {
      machineId: runs.machineId,
      status: runs.status,
      startedAt: runs.startedAt,
    })
    .from(runs)
    .where(isNotNull(runs.machineId))
    .orderBy(runs.machineId, desc(runs.startedAt));
  // `where` 已经去掉了没有机器的任务，Drizzle 推不出来。
  return rows as LastRun[];
}

/** 一台机器；没有时是 `undefined`。 */
export async function findMachine(db: Executor, id: string): Promise<MachineRow | undefined> {
  const [row] = await db.select().from(machines).where(eq(machines.id, id));
  return row;
}

/**
 * 改一台机器的名称。
 * @returns 有没有这台机器
 */
export async function renameMachine(db: Executor, id: string, name: string): Promise<boolean> {
  const updated = await db
    .update(machines)
    .set({ name })
    .where(eq(machines.id, id))
    .returning({ id: machines.id });
  return updated.length > 0;
}

/** 移除远端工作环境时锁住该行，防止检查所属 Bot 后新建的关联漏掉变更通知。 */
export async function lockMachineForRemoval(tx: Executor, id: string): Promise<void> {
  await tx.select({ id: machines.id }).from(machines).where(eq(machines.id, id)).for("update");
}

/** 一台机器上有没有 Bot。 */
export async function hasBots(db: Executor, machineId: string): Promise<boolean> {
  const [row] = await db.select({ id: bots.id }).from(bots).where(eq(bots.machineId, machineId));
  return row !== undefined;
}

/** 移除远端工作环境。外键清空关联的机器编号，原 Bot 保留 assigned，等待明确选择新环境。 */
export async function deleteMachine(db: Executor, id: string): Promise<void> {
  await db.delete(machines).where(eq(machines.id, id));
}

/** 认证所需的凭证哈希、主机身份和工作环境授权；没有这台机器时返回 `undefined`。 */
export async function findCredential(
  db: Executor,
  id: string,
): Promise<{ hash: string; isHost: boolean; workspace: boolean } | undefined> {
  const [row] = await db
    .select({
      hash: machines.credentialHash,
      isHost: machines.isHost,
      workspace: machines.workspace,
    })
    .from(machines)
    .where(eq(machines.id, id));
  return row;
}

/** 是否保存了另一份主机身份。调用方必须在主机注册事务内持有 `settings` 行锁。 */
export async function hasOtherHost(db: Executor, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: machines.id })
    .from(machines)
    .where(and(eq(machines.isHost, true), ne(machines.id, id)))
    .limit(1);
  return row !== undefined;
}

/**
 * 插一台新机器。
 * @returns 插进去了没有；这个 id 已经有一台机器时什么都不改，返回 `false`
 */
export async function insertMachine(db: Executor, values: NewMachine): Promise<boolean> {
  const inserted = await db
    .insert(machines)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: machines.id });
  return inserted.length > 0;
}

/** 仅为当前凭证仍有效的机器开启工作环境，避免同一 ID 在握手期间被移除后重新注册。 */
export async function enableWorkspace(db: Executor, id: string, hash: string): Promise<boolean> {
  const enabled = await db
    .update(machines)
    .set({ workspace: true })
    .where(and(eq(machines.id, id), eq(machines.credentialHash, hash)))
    .returning({ id: machines.id });
  return enabled.length > 0;
}

/** 发现向同一部署申请另一份主机身份时暂停旧环境，保留 ID、凭证和 Bot 关联供恢复。 */
export async function suspendHostWorkspaces(db: Executor): Promise<boolean> {
  const suspended = await db
    .update(machines)
    .set({ workspace: false })
    .where(and(eq(machines.isHost, true), eq(machines.workspace, true)))
    .returning({ id: machines.id });
  return suspended.length > 0;
}

/** 除了 `id` 这台以外，有没有别的机器叫 `name`。 */
export async function hasNamesake(db: Executor, name: string, id: string): Promise<boolean> {
  const [row] = await db
    .select({ id: machines.id })
    .from(machines)
    .where(and(eq(machines.name, name), ne(machines.id, id)));
  return row !== undefined;
}

/** runner 连上时报的、要写回机器表的几项。 */
export type MachineFacts = Pick<MachineRow, "os" | "arch" | "runnerVersion" | "lastSeenAt">;

/** 改一台机器的几列。 */
export async function updateMachine(
  db: Executor,
  id: string,
  changes: Partial<MachineFacts>,
): Promise<boolean> {
  const rows = await db
    .update(machines)
    .set(changes)
    .where(eq(machines.id, id))
    .returning({ id: machines.id });
  return rows.length > 0;
}

function memoryChanges(memory: string, at: Date) {
  return { memory, memoryUpdatedAt: at, memoryRevision: sql`${bots.memoryRevision} + 1` };
}

/** 同一环境并发执行的任务共用记忆文件，正常结束时按上报顺序保存。已删除或已换环境时返回 false。 */
export async function saveBotMemory(
  db: Executor,
  botId: string,
  machineId: string,
  memory: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(bots)
    .set(memoryChanges(memory, at))
    .where(and(eq(bots.id, botId), eq(bots.machineId, machineId)))
    .returning({ id: bots.id });
  return rows.length > 0;
}

/**
 * 补报只接受派发时的原环境和记忆版本。核对和递增在同一条更新里完成，避免竞争写入或重放。
 * @returns 任务或 Bot 消失、归属不符、版本未知或已经变化时返回 false
 */
export async function saveJobBotMemory(
  db: Executor,
  jobId: string,
  machineId: string,
  memory: string,
  at: Date,
): Promise<boolean> {
  const rows = await db
    .update(bots)
    .set(memoryChanges(memory, at))
    .from(runs)
    .where(
      and(
        eq(runs.id, jobId),
        eq(runs.machineId, machineId),
        eq(bots.id, runs.botId),
        eq(bots.machineId, machineId),
        eq(bots.memoryRevision, runs.memoryRevision),
      ),
    )
    .returning({ id: bots.id });
  return rows.length > 0;
}
