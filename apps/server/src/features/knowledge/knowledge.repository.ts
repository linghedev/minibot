/** 知识库的持久化和检索。绑定条件与词项匹配在同一条查询内执行。 */
import { and, arrayOverlaps, desc, eq, sql } from "drizzle-orm";
import { pgErrorCode, type Executor } from "#core/db/client.ts";
import {
  knowledgeBases as bases,
  knowledgeBindings as bindings,
  knowledgeDocuments as docs,
  knowledgeChunks as chunks,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

function rejected(error: unknown): never {
  if (pgErrorCode(error) === "23505") throw new AppError("conflict", "已有同名知识库");
  if (pgErrorCode(error) === "23503") throw new AppError("not-found", "知识库或 Bot 已不存在");
  throw error;
}

/** 列表页只取文档摘要，按入库时间倒序。 */
export async function catalog(db: Executor) {
  const [libraries, documents, links] = await Promise.all([
    db.select({ id: bases.id, name: bases.name }).from(bases).orderBy(desc(bases.createdAt)),
    db.select().from(docs).orderBy(desc(docs.createdAt)),
    db.select().from(bindings),
  ]);
  return { libraries, documents, links };
}

/** 重名时抛出冲突。 */
export async function create(db: Executor, name: string) {
  const [row] = await db.insert(bases).values({ name }).returning({ id: bases.id }).catch(rejected);
  return row!;
}

/** 调用方开启事务，确保文档和索引同时可见。 */
export async function insert(
  db: Executor,
  baseId: string,
  name: string,
  url: string | null,
  parts: { position: number; content: string; terms: string[] }[],
) {
  const [doc] = await db
    .insert(docs)
    .values({ baseId, name, url, count: parts.length })
    .returning({ id: docs.id })
    .catch(rejected);
  await db.insert(chunks).values(parts.map((part) => ({ ...part, documentId: doc!.id })));
  return doc!;
}

/** 删除文档时外键同时删除索引。 */
export async function remove(db: Executor, id: string) {
  await db.delete(docs).where(eq(docs.id, id));
}

/** 不返回用于检索的词项。 */
export async function read(db: Executor, id: string) {
  return db
    .select({ position: chunks.position, content: chunks.content })
    .from(chunks)
    .where(eq(chunks.documentId, id))
    .orderBy(chunks.position);
}

/** 重复绑定和解绑都无需报错。 */
export async function bind(db: Executor, baseId: string, botId: string, bound: boolean) {
  if (bound)
    await db.insert(bindings).values({ baseId, botId }).onConflictDoNothing().catch(rejected);
  else await db.delete(bindings).where(and(eq(bindings.baseId, baseId), eq(bindings.botId, botId)));
}

/** 先用 GIN 查交集，再按命中词数排名。 */
export async function search(db: Executor, botId: string, terms: string[]) {
  const score = sql<number>`(select count(*) from unnest(${chunks.terms}) word where word = any(${sql.param(terms, chunks.terms)}::text[]))`;
  return db
    .select({ name: docs.name, position: chunks.position, content: chunks.content })
    .from(chunks)
    .innerJoin(docs, eq(chunks.documentId, docs.id))
    .innerJoin(bindings, eq(docs.baseId, bindings.baseId))
    .where(and(eq(bindings.botId, botId), arrayOverlaps(chunks.terms, terms)))
    .orderBy(desc(score), desc(docs.createdAt), chunks.position)
    .limit(3);
}
