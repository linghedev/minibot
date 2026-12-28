/** 表定义和记录的读写。写入方先锁表定义，避免追加列和导入交错。 */
import { and, eq } from "drizzle-orm";
import type { TableDefinition } from "@minibot/protocol/api";
import { byBytes, type Executor } from "#core/db/client.ts";
import { bots, users, sharedTables, sharedRows } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 记录带数据库时间，返回网页前转成毫秒。 */
export type StoredRow = typeof sharedRows.$inferSelect;
/** 按创建顺序显示表，行号按写入顺序排列。 */
export async function readTables(db: Executor) {
  const tables = await db
    .select()
    .from(sharedTables)
    .orderBy(sharedTables.createdAt, byBytes(sharedTables.name));
  const rows = await db.select().from(sharedRows).orderBy(sharedRows.id);
  return { tables, rows };
}
/** 用账号标识区分同名成员。 */
export function members(db: Executor) {
  return db.select({ id: users.id, name: users.name, email: users.email }).from(users);
}
/** 只接受任务来源中的 Bot 身份。 */
export async function botName(db: Executor, id: string) {
  const [bot] = await db.select({ name: bots.name }).from(bots).where(eq(bots.id, id));
  if (!bot) throw new AppError("not-found", "没有这个 Bot");
  return bot.name;
}
/** 并发建同名表时只允许一次成功。 */
export async function createTable(db: Executor, { name, columns }: TableDefinition) {
  const added = await db
    .insert(sharedTables)
    .values({ name, columns })
    .onConflictDoNothing()
    .returning();
  if (!added.length) throw new AppError("conflict", "已有同名数据表");
}
/** 事务结束后释放锁。 */
export async function lockTable(db: Executor, name: string) {
  const [table] = await db
    .select()
    .from(sharedTables)
    .where(eq(sharedTables.name, name))
    .for("update");
  if (!table) throw new AppError("not-found", "没有这个数据表");
  return table;
}
/** 调用方已经锁住表定义并校验整组列。 */
export function setColumns(db: Executor, { name, columns }: TableDefinition) {
  return db.update(sharedTables).set({ columns }).where(eq(sharedTables.name, name));
}
/** 批量新增返回分配的行号。 */
export function insertRows(
  db: Executor,
  table: string,
  updatedBy: string,
  rows: StoredRow["cells"][],
) {
  return db
    .insert(sharedRows)
    .values(rows.map((cells) => ({ table, updatedBy, cells })))
    .returning();
}
/** 只合并本次提交的字段，保留其他成员对其余列的修改。 */
export async function patchRow(
  db: Executor,
  table: string,
  updatedBy: string,
  id: number,
  patch: StoredRow["cells"],
) {
  const where = and(eq(sharedRows.id, id), eq(sharedRows.table, table));
  const [row] = await db.select().from(sharedRows).where(where);
  if (!row) throw new AppError("not-found", "表里没有这条记录");
  return db
    .update(sharedRows)
    .set({ cells: { ...row.cells, ...patch }, updatedBy, updatedAt: new Date() })
    .where(where)
    .returning();
}
