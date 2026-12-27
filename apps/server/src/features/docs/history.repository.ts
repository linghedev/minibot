/**
 * 历史列表只查提交元数据。打开单个版本时，从最近的已发布版本或初始内容向前回放，
 * 每次只取一页增量。所有读取使用调用方的同一事务，避免把两次提交拼在一起。
 */
import { and, desc, eq, gt, lt, lte, sql } from "drizzle-orm";
import { replayChanges, type DocSnapshot } from "@minibot/doc";
import type { DocHistory, RevisionInfo } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import { docCommits, docOrigins, docPublications } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";
import { docRepo, type DocumentRecord } from "./docs.repository.ts";

const c = docCommits,
  p = docPublications,
  o = docOrigins;

async function list(
  db: Executor,
  record: DocumentRecord,
  before: number | undefined,
  limit: number,
): Promise<DocHistory> {
  const items: RevisionInfo[] = [];
  if (before !== undefined && before <= 1) return { latest: record.seq, items };
  const commits = await db
    .select({
      seq: c.seq,
      createdAt: c.createdAt,
      author: c.botName,
      authorId: c.botId,
      note: p.summary,
      published: sql<boolean>`${p.seq} is not null`,
    })
    .from(c)
    .leftJoin(p, and(eq(p.docId, c.docId), eq(p.seq, c.seq)))
    .where(and(eq(c.docId, record.id), before === undefined ? undefined : lt(c.seq, before)))
    .orderBy(desc(c.seq))
    .limit(limit);
  for (const { note, ...commit } of commits)
    items.push({ ...commit, ...(note && { note }), createdAt: commit.createdAt.getTime() });
  if (items.length === limit) return { latest: record.seq, items, before: items.at(-1)!.seq };
  const [origin] = await db.select({ author: o.botName }).from(o).where(eq(o.docId, record.id));
  const [publication] = await db
    .select({ seq: p.seq, note: p.summary })
    .from(p)
    .where(and(eq(p.docId, record.id), eq(p.seq, 1)));
  items.push({
    seq: 1,
    author: origin?.author ?? record.botName,
    createdAt: record.createdAt.getTime(),
    published: !!publication,
    ...(publication?.note && { note: publication.note }),
  });
  return { latest: record.seq, items };
}

async function atRevision(db: Executor, row: DocumentRecord, seq: number): Promise<DocSnapshot> {
  if (seq > row.seq || seq < 1) throw new AppError("not-found", "找不到这条历史记录");
  if (seq === row.seq) return docRepo.snapshot(db, row);
  const [frozen] = await db
    .select({ snapshot: p.snapshot })
    .from(p)
    .where(and(eq(p.docId, row.id), lte(p.seq, seq)))
    .orderBy(desc(p.seq))
    .limit(1);
  const [base] = frozen
    ? [frozen]
    : await db.select({ snapshot: o.snapshot }).from(o).where(eq(o.docId, row.id));
  // 旧库只有最新状态和反向变更，缺少初始快照时从最新状态向前还原。
  let doc = base?.snapshot ?? (await docRepo.snapshot(db, row));
  const forward = doc.seq <= seq;
  while (doc.seq !== seq) {
    const changes = await db
      .select({ seq: c.seq, delta: forward ? c.delta : c.inverse })
      .from(c)
      .where(
        and(
          eq(c.docId, row.id),
          gt(c.seq, Math.min(seq, doc.seq)),
          lte(c.seq, Math.max(seq, doc.seq)),
        ),
      )
      .orderBy(forward ? c.seq : desc(c.seq))
      .limit(64);
    if (!changes.length) throw new AppError("conflict", "历史记录不完整，无法还原");
    for (const [index, change] of changes.entries()) {
      if (change.seq !== (forward ? doc.seq + index + 1 : doc.seq - index))
        throw new AppError("conflict", "历史记录不完整，无法还原");
    }
    doc = replayChanges(
      doc,
      forward ? changes : changes.map(({ seq: position, delta }) => ({ seq: position - 1, delta })),
    );
  }
  return doc;
}

/** 仅在创建文档时额外保存初始快照，交接维护者或再次交付不会修改首次署名。 */
export const historyRepo = {
  async start(db: Executor, row: DocumentRecord, snapshot: DocSnapshot) {
    await db.insert(o).values({ docId: row.id, botId: row.botId, botName: row.botName, snapshot });
  },
  list,
  snapshot: atRevision,
};
