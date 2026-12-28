/**
 * Bot 的数据库查询：`bots` 表、每个 Bot 自己的对话，以及判断要不要建主机 Bot 时读写的几处。
 * 本功能的 `bots.service.ts`（Bot 的增删改查）和 `host-bot.service.ts`（首次初始化时建主机 Bot）共用。
 * 数据库拒绝写入时的错误码（重名、外键）在这里换成 `AppError`。
 */
import { and, asc, eq, sql } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import { bots, channels, machines, settings, users } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** `bots` 表的一行。 */
export type BotRow = typeof bots.$inferSelect;

/** 一个 Bot、自己的对话 ID，以及当前机器是否获准承载工作环境。 */
export type BotWithChat = { bot: BotRow; chatId: string; machineWorkspace: boolean | null };

type BotColumns = typeof bots.$inferInsert;

/** 新建 Bot 时写的列。职责说明、思考强度和记忆等未指定的列用表的默认值。 */
export type NewBot = Pick<
  BotColumns,
  | "name"
  | "machineId"
  | "workspaceAssignment"
  | "prompt"
  | "model"
  | "avatarShape"
  | "avatarColor"
  | "thinking"
>;

/** 编辑 Bot 时能改的列，只改写了的。`model` 为 `null` 是改回默认模型。 */
export type BotChanges = {
  [
    K in "name" | "prompt" | "model" | "thinking" | "memory" | "machineId" | "workspaceAssignment"
  ]?: BotColumns[K] | undefined;
};

// 写入被数据库拒绝时，换成给用户看的原因；别的错原样抛出。
// 名称的唯一索引是 `lower(name)`，所以两个人同时用同一个名字时也只有一个成功，不用先查一遍。
function rejected(error: unknown, name: string | undefined): never {
  const code = pgErrorCode(error);
  if (code === "23505")
    throw new AppError("conflict", `已经有一个叫「${name}」的 Bot 了，换一个名称`);
  if (code === "23503") throw new AppError("not-found", "这个工作环境不存在，请刷新后重试");
  throw error;
}

/** 全部 Bot 和各自对话的 id，按新建的先后（创建时间，同一时刻按 id）。 */
export async function listBots(db: Executor): Promise<BotWithChat[]> {
  return db
    .select({ bot: bots, chatId: channels.id, machineWorkspace: machines.workspace })
    .from(bots)
    .innerJoin(channels, eq(channels.botId, bots.id))
    .leftJoin(machines, eq(machines.id, bots.machineId))
    .orderBy(asc(bots.createdAt), asc(bots.id));
}

/** 一个 Bot 和它自己的对话的 id；没有这个 Bot 时是 `undefined`。 */
export async function findBot(db: Executor, id: string): Promise<BotWithChat | undefined> {
  const [row] = await db
    .select({ bot: bots, chatId: channels.id, machineWorkspace: machines.workspace })
    .from(bots)
    .innerJoin(channels, eq(channels.botId, bots.id))
    .leftJoin(machines, eq(machines.id, bots.machineId))
    .where(eq(bots.id, id));
  return row;
}

/** 有没有这个 Bot。 */
export async function botExists(db: Executor, id: string): Promise<boolean> {
  const [row] = await db.select({ id: bots.id }).from(bots).where(eq(bots.id, id));
  return row !== undefined;
}

/**
 * Bot 的名称、模型、工作环境关联和自己的对话。`machineId` 为空时要结合分配记录判断是否待确认。
 * @returns 没有这个 Bot 时是 `undefined`
 */
export async function findPlacement(
  db: Executor,
  id: string,
): Promise<
  { name: string; model: string | null; machineId: string | null; chatId: string } | undefined
> {
  const [row] = await db
    .select({ name: bots.name, model: bots.model, machineId: bots.machineId, chatId: channels.id })
    .from(bots)
    .innerJoin(channels, eq(channels.botId, bots.id))
    .where(eq(bots.id, id));
  return row;
}

/** 在分配事务内读取机器授权和名称，防止写入前它被移除或收回授权。 */
export async function lockWorkspaceCandidate(
  db: Executor,
  machineId: string,
): Promise<{ name: string; workspace: boolean } | undefined> {
  const [row] = await db
    .select({ name: machines.name, workspace: machines.workspace })
    .from(machines)
    .where(eq(machines.id, machineId))
    .for("share");
  return row;
}

/**
 * 插一个 Bot（不含它的对话，见 `insertBotChat`）。
 * @returns 新 Bot 的 id
 * @throws 名称和已有的 Bot 重复（不分大小写）时抛 `AppError("conflict", …)`；
 *   `machineId` 指的机器不存在时抛 `AppError("not-found", "这个工作环境不存在，请刷新后重试")`
 */
export async function insertBot(db: Executor, values: NewBot): Promise<string> {
  const [row] = await db
    .insert(bots)
    .values(values)
    .returning({ id: bots.id })
    .catch((error: unknown) => rejected(error, values.name));
  // `insert … returning` 插一行就返回一行。
  return row!.id;
}

/** 给 Bot 建它自己的对话（每个 Bot 恰好一个）。 */
export async function insertBotChat(db: Executor, botId: string): Promise<string> {
  const [row] = await db.insert(channels).values({ botId }).returning({ id: channels.id });
  return row!.id;
}

/**
 * 改一个 Bot 的几列。`changes` 不能为空，只在实际更换工作环境时传 `machineId`。
 * @returns 有没有这个 Bot；没有时什么都没改
 * @throws 同 `insertBot`：改成的名称重名、换到的机器不存在
 */
export async function updateBot(db: Executor, id: string, changes: BotChanges): Promise<boolean> {
  const updated = await db
    .update(bots)
    .set({
      ...changes,
      // 即使换回同一台机器，也不再接受上一次分配期间的旧任务补报。
      ...(changes.memory !== undefined && { memoryUpdatedAt: new Date() }),
      ...((changes.machineId !== undefined || changes.memory !== undefined) && {
        memoryRevision: sql`${bots.memoryRevision} + 1`,
      }),
    })
    .where(eq(bots.id, id))
    .returning({ id: bots.id })
    .catch((error: unknown) => rejected(error, changes.name));
  return updated.length > 0;
}

/** 删掉一个 Bot：它自己的对话、任务、例行任务、技能和连接由外键级联删除，已交付的成果和群聊里的发言保留。 */
export async function deleteBot(db: Executor, id: string): Promise<void> {
  await db.delete(bots).where(eq(bots.id, id));
}

/**
 * 锁住 `settings` 那一行（`select … for update`，锁到事务结束），读出主机 Bot 是否已经建过。要在事务里调用。
 * @returns 还没有 `settings` 那一行时是 `undefined`
 */
export async function lockHostBotCreated(tx: Executor): Promise<boolean | undefined> {
  const [row] = await tx
    .select({ created: settings.hostBotCreated })
    .from(settings)
    .where(eq(settings.id, 1))
    .for("update");
  return row?.created;
}

/** 有没有成员，也就是第一个账号建好了没有。 */
export async function hasMember(db: Executor): Promise<boolean> {
  const [user] = await db.select({ id: users.id }).from(users).limit(1);
  return user !== undefined;
}

/** 已授权的主机 ID。首台主机未接入或正在等待恢复原身份时返回 `undefined`。 */
export async function findHostMachineId(db: Executor): Promise<string | undefined> {
  const [host] = await db
    .select({ id: machines.id })
    .from(machines)
    .where(and(eq(machines.isHost, true), eq(machines.workspace, true)))
    .orderBy(asc(machines.createdAt), asc(machines.id))
    .limit(1);
  return host?.id;
}

/** 持有 `settings` 行锁时，把等候默认环境的 Bot 分配到已获准的主机。旧版未安排的 Bot 不受影响。 */
export async function assignDefaultWorkspace(db: Executor, machineId: string): Promise<number> {
  const rows = await db
    .update(bots)
    .set({ machineId, workspaceAssignment: "assigned" })
    .where(eq(bots.workspaceAssignment, "default"))
    .returning({ id: bots.id });
  return rows.length;
}

/** 全部 Bot 的名称，转成了小写（名称不分大小写地唯一）。 */
export async function lowercaseBotNames(db: Executor): Promise<Set<string>> {
  const rows = await db.select({ name: sql<string>`lower(${bots.name})` }).from(bots);
  return new Set(rows.map((row) => row.name));
}

/** 记下主机 Bot 已经建过：之后它被删了也不再建。 */
export async function markHostBotCreated(db: Executor): Promise<void> {
  await db.update(settings).set({ hostBotCreated: true }).where(eq(settings.id, 1));
}
