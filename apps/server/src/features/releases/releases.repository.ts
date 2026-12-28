/** 按消息发送、文档更新和成果交付时间取材。资料库只展示已交付且未回收的文档。 */
import type { ReleaseScope, ReleaseSource } from "@minibot/protocol/api";
import { sql, and, desc, eq, gte, inArray, isNotNull, isNull, lt } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  deliverables,
  documents,
  docNodes,
  files,
  messages,
  releases,
} from "#core/db/schema/index.ts";

const visible = and(isNotNull(documents.deliveredAt), isNull(documents.trashedAt));
const chat = { id: channels.id, name: channels.name, botId: channels.botId, botName: bots.name };
const file = { id: files.id, name: files.name };
/** 选择来源时只返回名称和编号。 */
export async function catalog(db: Executor) {
  const [chats, docs, artifacts] = await Promise.all([
    db
      .select(chat)
      .from(channels)
      .leftJoin(bots, eq(channels.botId, bots.id))
      .orderBy(desc(channels.createdAt)),
    db
      .select({ id: documents.id, manifest: documents.manifest })
      .from(documents)
      .where(visible)
      .orderBy(desc(documents.updatedAt)),
    db
      .select(file)
      .from(deliverables)
      .innerJoin(files, eq(deliverables.fileId, files.id))
      .orderBy(desc(deliverables.createdAt)),
  ]);
  return { chats, docs, artifacts };
}

/** 手选对话取全部消息，按日期时只取区间内的消息。 */
export async function material(db: Executor, scope: ReleaseScope) {
  function filter(
    kind: ReleaseSource["kind"],
    id: typeof channels.id | typeof documents.id | typeof files.id,
    time: typeof messages.createdAt | typeof documents.updatedAt | typeof deliverables.createdAt,
  ) {
    return "sources" in scope
      ? inArray(
          id,
          scope.sources.filter((s) => s.kind === kind).map((s) => s.id),
        )
      : and(gte(time, new Date(scope.start)), lt(time, new Date(scope.end)));
  }
  const [chats, docs, artifacts] = await Promise.all([
    db
      .select({ ...chat, messageId: messages.id, parts: messages.parts })
      .from(messages)
      .innerJoin(channels, eq(messages.channelId, channels.id))
      .leftJoin(bots, eq(channels.botId, bots.id))
      .where(filter("对话", channels.id, messages.createdAt))
      .orderBy(desc(messages.createdAt))
      .limit(1001),
    db
      .select({ id: documents.id, manifest: documents.manifest, node: docNodes.node })
      .from(documents)
      .leftJoin(
        docNodes,
        and(eq(documents.id, docNodes.docId), sql`${docNodes.node}->>'type' = 'Markdown'`),
      )
      .where(and(visible, filter("文档", documents.id, documents.updatedAt)))
      .orderBy(desc(documents.updatedAt)),
    db
      .select({ ...file, note: deliverables.note })
      .from(deliverables)
      .innerJoin(files, eq(deliverables.fileId, files.id))
      .where(filter("成果", files.id, deliverables.createdAt))
      .orderBy(desc(deliverables.createdAt)),
  ]);
  return { chats, docs, artifacts };
}
/** 历史按发布时间倒序。 */
export function history(db: Executor) {
  return db.select().from(releases).orderBy(desc(releases.createdAt), desc(releases.version));
}
/** 仅允许从当前版本继续追加。 */
export async function latest(db: Executor, id: string) {
  return (
    await db
      .select({ version: releases.version })
      .from(releases)
      .where(eq(releases.id, id))
      .orderBy(desc(releases.version))
      .limit(1)
  )[0]?.version;
}
/** 并发发布相同版本时，后写入的请求返回空值。 */
export async function append(db: Executor, row: typeof releases.$inferInsert) {
  return (await db.insert(releases).values(row).onConflictDoNothing().returning())[0];
}
