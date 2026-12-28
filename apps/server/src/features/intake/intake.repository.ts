/** 表单读写。列表只查标题、状态和数量，公开接口不加载回答。 */
import { randomUUID } from "node:crypto";
import type { Intake, IntakeForm } from "@minibot/protocol/api";
import { count, desc, eq } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { intakeForms as forms, intakeEntries as entries } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 最新发布的表单在前，空表也要列出。 */
export function listForms(db: Executor) {
  return db
    .select({ id: forms.id, title: forms.title, closed: forms.closed, count: count(entries.id) })
    .from(forms)
    .leftJoin(entries, eq(forms.id, entries.formId))
    .groupBy(forms.id)
    .orderBy(desc(forms.createdAt));
}
/** 生成不可枚举的填写地址。 */
export async function publish(db: Executor, body: Intake) {
  const form = { ...body, id: randomUUID(), closed: false };
  await db.insert(forms).values(form);
  return form;
}
/** 提交时在事务内锁住表单，关闭操作要等这批提交完成。 */
export async function readForm(db: Executor, id: string, lock = false): Promise<IntakeForm> {
  const query = db.select().from(forms).where(eq(forms.id, id));
  const [row] = await (lock ? query.for("share") : query);
  if (!row) throw new AppError("not-found", "没有这个表单");
  return { id, title: row.title, questions: row.questions, closed: row.closed };
}
/** 关闭不影响已收到的回答，重复关闭也成功。 */
export async function closeForm(db: Executor, id: string) {
  const rows = await db
    .update(forms)
    .set({ closed: true })
    .where(eq(forms.id, id))
    .returning({ id: forms.id });
  if (!rows.length) throw new AppError("not-found", "没有这个表单");
}
/** 按提交时间倒序，时间相同按主键排序。 */
export function readEntries(db: Executor, id: string) {
  return db
    .select()
    .from(entries)
    .where(eq(entries.formId, id))
    .orderBy(desc(entries.createdAt), entries.id);
}
/** 调用方在同一事务里检查收集状态。 */
export async function saveEntry(db: Executor, formId: string, answers: string[][]) {
  await db.insert(entries).values({ id: randomUUID(), formId, answers });
}
