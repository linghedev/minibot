/** 团队资料索引只读标题和文件元数据。与资料库一样排除回收站、未交付文档和未发送的上传。 */
import type { TagChange } from "@minibot/protocol/api";
import { and, desc, eq, isNotNull, isNull, or, sql } from "drizzle-orm";
import { byBytes, type Executor, pgErrorCode } from "#core/db/client.ts";
import {
  bots,
  channels,
  contentTags as tags,
  deliverables as d,
  documents,
  files,
  messageAttachments as a,
  messages,
  tagLinks as links,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

const visibleDoc = and(isNull(documents.trashedAt), isNotNull(documents.deliveredAt));
function listedFiles(db: Executor) {
  return db
    .select({
      file: files,
      delivery: d.id,
      source: d.botName,
      chatId: sql<string | null>`coalesce(${d.channelId},${messages.channelId})`,
      messageId: sql<string | null>`coalesce(${d.messageId},${a.messageId})`,
    })
    .from(files)
    .leftJoin(d, eq(d.fileId, files.id))
    .leftJoin(a, eq(a.fileId, files.id))
    .leftJoin(messages, eq(messages.id, a.messageId))
    .$dynamic();
}
const visibleFile = or(isNotNull(d.id), isNotNull(a.messageId));

/** 调用方在同一快照内读取内容和关联。 */
export async function readIndex(db: Executor) {
  const labels = await db.select().from(tags).orderBy(byBytes(tags.name));
  const chats = await db
    .select({
      id: channels.id,
      botId: channels.botId,
      title: sql<string>`coalesce(${channels.name},${bots.name})`,
    })
    .from(channels)
    .leftJoin(bots, eq(channels.botId, bots.id))
    .orderBy(desc(channels.createdAt));
  const docs = await db
    .select({
      id: documents.id,
      title: sql<string>`${documents.manifest}->>'title'`,
      source: documents.botName,
    })
    .from(documents)
    .where(visibleDoc)
    .orderBy(desc(documents.deliveredAt));
  const entries = await listedFiles(db).where(visibleFile).orderBy(desc(files.createdAt));
  const assignments = await db.select().from(links);
  return { labels, chats, docs, entries, assignments };
}

async function exists(db: Executor, { kind, target }: Extract<TagChange, { action: "assign" }>) {
  if (kind === "file")
    return (await listedFiles(db).where(and(visibleFile, eq(files.id, target)))).length > 0;
  if (kind === "doc")
    return (
      (
        await db
          .select({ id: documents.id })
          .from(documents)
          .where(and(visibleDoc, eq(documents.id, target)))
      ).length > 0
    );
  return (
    (await db.select({ id: channels.id }).from(channels).where(eq(channels.id, target))).length > 0
  );
}

/** 单条关联重复添加或移除都成功。外键处理并发删除。 */
export async function writeTag(db: Executor, change: TagChange) {
  const missing = new AppError("not-found", "标签或内容已不存在");
  try {
    switch (change.action) {
      case "create":
        await db.insert(tags).values({ name: change.name, color: change.color });
        break;
      case "edit":
        if (
          !(
            await db
              .update(tags)
              .set({ name: change.name, color: change.color })
              .where(eq(tags.id, change.id))
              .returning()
          ).length
        )
          throw missing;
        break;
      case "delete":
        if (!(await db.delete(tags).where(eq(tags.id, change.id)).returning()).length)
          throw missing;
        break;
      case "assign": {
        const { kind, target, id } = change;
        if (change.active) {
          if (!(await exists(db, change))) throw missing;
          await db
            .insert(links)
            .values({ tagId: id, [kind]: target })
            .onConflictDoNothing();
        } else await db.delete(links).where(and(eq(links.tagId, id), eq(links[kind], target)));
        break;
      }
    }
  } catch (error) {
    if (pgErrorCode(error) === "23505") throw new AppError("conflict", "已有同名标签");
    if (pgErrorCode(error) === "23503") throw missing;
    throw error;
  }
}
