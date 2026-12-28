/** 周报只读取团队共享的消息正文、资料库交付记录和发布摘要。 */
import type { WeeklyDraft } from "@minibot/protocol/api";
import { and, desc, eq, gte, isNull, lt, ne, sql, type SQLWrapper } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  channels,
  deliverables,
  documents,
  docPublications,
  files,
  messages,
  settings,
  weeklyReports,
} from "#core/db/schema/index.ts";

/** 两侧分别按当地午夜换算，跨夏令时的一周未必有 168 小时。 */
export async function sources(db: Executor, start: string) {
  const [team] = await db.select({ zone: settings.defaultTimezone }).from(settings);
  const midnight = (days: number) =>
    sql`(${start}::date + ${days}::int)::timestamp at time zone ${team!.zone}`;
  const within = (column: SQLWrapper) => and(gte(column, midnight(0)), lt(column, midnight(7)));
  const [conversation, artifacts, docs, publications] = await Promise.all([
    db
      .select({
        id: messages.id,
        channel: messages.channelId,
        bot: channels.botId,
        parts: messages.parts,
      })
      .from(messages)
      .innerJoin(channels, eq(messages.channelId, channels.id))
      .where(and(within(messages.createdAt), ne(messages.authorKind, "routine")))
      .orderBy(desc(messages.createdAt)),
    db
      .select({ id: files.id, name: files.name, note: deliverables.note })
      .from(deliverables)
      .innerJoin(files, eq(files.id, deliverables.fileId))
      .where(within(deliverables.createdAt))
      .orderBy(desc(deliverables.createdAt)),
    db
      .select({
        id: documents.id,
        title: sql<string>`${documents.manifest}->>'title'`,
        summary: sql<string>`${documents.manifest}->>'summary'`,
        current: within(documents.updatedAt)!.mapWith(Boolean),
      })
      .from(documents)
      .where(and(isNull(documents.trashedAt), within(documents.deliveredAt))),
    db
      .select({
        id: documents.id,
        seq: docPublications.seq,
        title: sql<string>`${docPublications.snapshot}->>'title'`,
        summary: docPublications.summary,
      })
      .from(docPublications)
      .innerJoin(documents, eq(documents.id, docPublications.docId))
      .where(and(isNull(documents.trashedAt), within(docPublications.createdAt)))
      .orderBy(desc(docPublications.createdAt)),
  ]);
  return { conversation, artifacts, docs, publications };
}

/** 返回确认时保存的原文。 */
export async function save(db: Executor, draft: WeeklyDraft, author: string) {
  const [row] = await db
    .insert(weeklyReports)
    .values({ ...draft, author })
    .returning();
  return row!;
}
/** 先按周倒序，同一周最近确认的在前。 */
export async function history(db: Executor) {
  const { id, start, author, createdAt } = weeklyReports;
  return db
    .select({ id, start, author, createdAt })
    .from(weeklyReports)
    .orderBy(desc(start), desc(createdAt));
}
/** 链接不存在时由服务层处理。 */
export async function find(db: Executor, id: string) {
  const [row] = await db.select().from(weeklyReports).where(eq(weeklyReports.id, id));
  return row;
}
