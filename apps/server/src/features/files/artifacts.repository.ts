/** 产物目录只读文件元数据、文档提交署名和对话中的文档卡片，不加载快照或消息正文。 */
import { and, desc, eq, inArray, isNotNull, isNull, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  artifactProjects,
  bots,
  channels,
  deliverables,
  docCommits,
  docOrigins,
  documents,
  files,
  messageAttachments,
  messages,
  runs,
  users,
} from "#core/db/schema/index.ts";
import type { ArtifactProject } from "@minibot/protocol/api";

const source = {
  messageId: messages.id,
  chatId: channels.id,
  chatName: channels.name,
  chatBot: channels.botId,
  chatBotName: bots.name,
  origin: runs.origin,
  member: users.name,
};
const initiator = sql<string>`case when ${messages.authorKind}='member' then ${messages.authorId} else ${runs.origin}->>'memberId' end`;

/** 未发送的上传、未交付的草稿和回收站中的文档不进入目录。 */
export async function artifactRows(db: Executor, pending: string[]) {
  const attachments = await db
    .select({
      file: files,
      botId: deliverables.botId,
      botName: deliverables.botName,
      author: messages.authorId,
      ...source,
      at: sql<Date>`coalesce(${deliverables.createdAt},${messages.createdAt},${files.createdAt})`.mapWith(
        files.createdAt,
      ),
    })
    .from(files)
    .leftJoin(deliverables, eq(deliverables.fileId, files.id))
    .leftJoin(messageAttachments, eq(messageAttachments.fileId, files.id))
    .leftJoin(
      messages,
      eq(messages.id, sql`coalesce(${deliverables.messageId},${messageAttachments.messageId})`),
    )
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .leftJoin(bots, eq(bots.id, channels.botId))
    .leftJoin(runs, eq(runs.id, messages.runId))
    .leftJoin(users, eq(users.id, initiator))
    .where(
      or(
        isNotNull(deliverables.id),
        and(isNotNull(messageAttachments.fileId), eq(messages.authorKind, "member")),
      ),
    );
  const active = and(isNull(documents.trashedAt), isNotNull(documents.deliveredAt));
  const docs = await db
    .select({
      id: documents.id,
      title: sql<string>`${documents.manifest}->>'title'`,
      createdAt: documents.createdAt,
      botId: documents.botId,
      botName: documents.botName,
      originalId: docOrigins.botId,
      originalName: docOrigins.botName,
    })
    .from(documents)
    .leftJoin(docOrigins, eq(docOrigins.docId, documents.id))
    .where(active);
  const commits = await db
    .select({
      id: docCommits.docId,
      seq: docCommits.seq,
      botId: docCommits.botId,
      botName: docCommits.botName,
      createdAt: docCommits.createdAt,
    })
    .from(docCommits)
    .innerJoin(documents, eq(documents.id, docCommits.docId))
    .where(active);
  const cards = await db
    .select({
      ...source,
      parts: sql<
        { docId: string; seq?: number }[]
      >`jsonb_path_query_array(${messages.parts}, '$[*] ? (@.kind == "doc")')`,
    })
    .from(messages)
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .leftJoin(bots, eq(bots.id, channels.botId))
    .leftJoin(runs, eq(runs.id, messages.runId))
    .leftJoin(users, eq(users.id, initiator))
    .where(or(inArray(messages.id, pending), sql`${messages.parts} @> '[{"kind":"doc"}]'::jsonb`))
    .orderBy(desc(messages.createdAt));
  return { attachments, docs, commits, cards, projects: await db.select().from(artifactProjects) };
}

/** 每份产物最多有一个项目。 */
export async function saveProject(db: Executor, body: ArtifactProject) {
  if (!body.project) await db.delete(artifactProjects).where(eq(artifactProjects.key, body.key));
  else
    await db
      .insert(artifactProjects)
      .values(body)
      .onConflictDoUpdate({ target: artifactProjects.key, set: { project: body.project } });
}
