/**
 * 任务（`runs` 表）的查询，和开始任务时要读的几处：全部 Bot、机器的名称和上次在线的时间、设置里的默认模型、默认时区和团队记忆。
 * 只给对话这个功能里管任务的几个 service 用（`runs.service.ts`、`dispatch.service.ts`、`finish.service.ts`）。
 */
import { and, eq, notInArray } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { bots, machines, runs, settings } from "#core/db/schema/index.ts";

/** `runs` 表的一行。 */
export type RunRow = typeof runs.$inferSelect;

/** 开始一次任务时写的列；不写的列用表的默认值（状态 `running`、开始时间、用量为 0）。 */
export type NewRun = Pick<
  typeof runs.$inferInsert,
  | "id"
  | "channelId"
  | "sessionId"
  | "botId"
  | "machineId"
  | "fireId"
  | "workspaceId"
  | "modelRef"
  | "origin"
> & { memoryRevision: number };

/** 任务结束时写的列：状态、原因、结束时间和四项用量。 */
export type RunEnding = Pick<
  typeof runs.$inferInsert,
  | "status"
  | "error"
  | "endedAt"
  | "samples"
  | "inputTokens"
  | "outputTokens"
  | "cacheReadTokens"
  | "cacheWriteTokens"
>;

/** 唤醒 Bot 时要用的 Bot 的几列。 */
export type WakeBot = Pick<
  typeof bots.$inferSelect,
  | "id"
  | "name"
  | "machineId"
  | "workspaceAssignment"
  | "prompt"
  | "model"
  | "thinking"
  | "memory"
  | "memoryRevision"
> & { workspaceAuthorized: boolean | null };

/** 唤醒 Bot 时要用的几项设置。 */
export type WakeSettings = {
  defaultTimezone: string;
  teamMemory: string;
  defaultModel: string | null;
};

/**
 * 插一行任务。
 * @returns 插好的整行，带着数据库填的开始时间
 */
export async function insertRun(db: Executor, values: NewRun): Promise<RunRow> {
  const [row] = await db.insert(runs).values(values).returning();
  // `insert … returning` 插一行就返回一行。
  return row!;
}

/** 写任务结束时的状态和用量。任务已经不在了（随 Bot、机器、对话级联删掉）时什么都不改，不算出错。 */
export async function finishRun(db: Executor, id: string, ending: RunEnding): Promise<void> {
  await db.update(runs).set(ending).where(eq(runs.id, id));
}

/** 一次任务；没有时是 `undefined`。 */
export async function findRun(db: Executor, id: string): Promise<RunRow | undefined> {
  const [row] = await db.select().from(runs).where(eq(runs.id, id));
  return row;
}

/** 把一次任务标成已停止，结束时间是 `endedAt`。 */
export async function cancelRun(db: Executor, id: string, endedAt: Date): Promise<void> {
  await db.update(runs).set({ status: "cancelled", endedAt }).where(eq(runs.id, id));
}

/**
 * 把库里还是 `running`、又不在 `keep` 里的任务标成失败，原因是 `error`。
 * @returns 标了的任务的 id
 */
export async function failRunning(
  db: Executor,
  keep: readonly string[],
  error: string,
): Promise<string[]> {
  const rows = await db
    .update(runs)
    .set({ status: "failed", error, endedAt: new Date() })
    // `not in` 的列表不能是空的，所以多放一个不会是任务 id 的空字符串。
    .where(and(eq(runs.status, "running"), notInArray(runs.id, ["", ...keep])))
    .returning({ id: runs.id });
  return rows.map((row) => row.id);
}

/** 一个对话里还在执行的任务的 id（库里是 `running` 的）。 */
export async function runningRunIds(db: Executor, chatId: string): Promise<string[]> {
  const rows = await db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.channelId, chatId), eq(runs.status, "running")));
  return rows.map((row) => row.id);
}

/** 全部 Bot 唤醒时要用的几列。 */
export async function listWakeBots(db: Executor): Promise<WakeBot[]> {
  return db
    .select({
      id: bots.id,
      name: bots.name,
      machineId: bots.machineId,
      workspaceAssignment: bots.workspaceAssignment,
      workspaceAuthorized: machines.workspace,
      prompt: bots.prompt,
      model: bots.model,
      thinking: bots.thinking,
      memory: bots.memory,
      memoryRevision: bots.memoryRevision,
    })
    .from(bots)
    .leftJoin(machines, eq(machines.id, bots.machineId));
}

/** 任务被不同主体插话后，余下步骤不能再沿用原来的个人或例行任务权限。 */
export async function markMixed(db: Executor, jobId: string): Promise<void> {
  await db
    .update(runs)
    .set({ origin: { kind: "mixed" } })
    .where(and(eq(runs.id, jobId), eq(runs.status, "running")));
}

/** 一台机器的名称；没有这台机器时是 `undefined`。 */
export async function findMachineName(db: Executor, id: string): Promise<string | undefined> {
  const [row] = await db.select({ name: machines.name }).from(machines).where(eq(machines.id, id));
  return row?.name;
}

/** 一台机器上次在线的时间；没有这台机器时是 `undefined`。 */
export async function findMachineLastSeen(db: Executor, id: string): Promise<Date | undefined> {
  const [row] = await db
    .select({ lastSeenAt: machines.lastSeenAt })
    .from(machines)
    .where(eq(machines.id, id));
  return row?.lastSeenAt;
}

/**
 * 设置里唤醒 Bot 要用的几项。`settings` 那一行在 server 启动时就插好了；万一没有，按第一次启动时会插入的值给：
 * server 所在机器的时区、空的团队记忆、没有默认模型。
 */
export async function readWakeSettings(db: Executor): Promise<WakeSettings> {
  const [row] = await db
    .select({
      defaultTimezone: settings.defaultTimezone,
      teamMemory: settings.teamMemory,
      defaultModel: settings.defaultModel,
    })
    .from(settings);
  return (
    row ?? {
      defaultTimezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      teamMemory: "",
      defaultModel: null,
    }
  );
}
