/** 术语按名称排序。规范化后的名称仅在库内判重。 */
import { randomUUID } from "node:crypto";
import type { TermInput } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { byBytes, pgErrorCode, type Executor } from "#core/db/client.ts";
import { glossary } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

const { id, name, definition, category, aliases, avoided } = glossary;
const fields = { id, name, definition, category, aliases, avoided };

/** 只读已确认的条目。 */
export function listTerms(db: Executor) {
  return db.select(fields).from(glossary).orderBy(byBytes(name));
}

/** 不传编号时创建，编辑已删除的条目不会重新创建。 */
export async function saveTerm(db: Executor, input: TermInput, termId?: string) {
  const values = { ...input, nameKey: input.name.toLowerCase() };
  try {
    const [term] =
      termId === undefined
        ? await db
            .insert(glossary)
            .values({ ...values, id: randomUUID() })
            .returning(fields)
        : await db.update(glossary).set(values).where(eq(id, termId)).returning(fields);
    if (!term) throw new AppError("not-found", "术语已删除");
    return term;
  } catch (error) {
    if (pgErrorCode(error) === "23505")
      throw new AppError("conflict", "已有同名术语，请编辑原条目");
    throw error;
  }
}

/** 重复删除视为成功。 */
export async function deleteTerm(db: Executor, termId: string) {
  await db.delete(glossary).where(eq(id, termId));
}
