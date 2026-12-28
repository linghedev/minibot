/** 网页端对话全队共享。只取正文段、资料库已交付的文档和成果、已安装的技能，排除工具参数和草案。 */
import { and, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import {
  bots,
  channels,
  deliverables,
  documents,
  docNodes,
  files,
  messages,
  skills,
  users,
} from "#core/db/schema/index.ts";

/** 用字面子串筛选正文，避免把整份历史消息和文档读到进程里。 */
export async function searchTextRows(db: Db, terms: string[], sample = false) {
  const matches = (value: SQL) =>
    or(...terms.map((term) => sql`strpos(lower(${value}),lower(${term}))>0`));
  const body = sql<string>`(select p->>'text' from jsonb_array_elements(${messages.parts}) p where p->>'kind'='text' and ${matches(sql`p->>'text'`)} limit 1)`;
  const node = sql<string>`(select prop.value from ${docNodes} cross join lateral jsonb_each_text(${docNodes.node}->'props') prop where ${docNodes.docId}=${documents.id} and ${matches(sql`prop.value`)} limit 1)`;
  const chat = db
    .select({
      id: messages.id,
      at: messages.createdAt,
      kind: messages.authorKind,
      author: messages.authorId,
      routine: messages.routineName,
      bot: channels.botId,
      channel: channels.id,
      name: channels.name,
      text: body,
    })
    .from(messages)
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .where(isNotNull(body));
  const docs = db
    .select({
      id: documents.id,
      at: documents.updatedAt,
      author: documents.botId,
      name: documents.botName,
      title: sql<string>`${documents.manifest}->>'title'`,
      summary: sql<string>`${documents.manifest}->>'summary'`,
      text: node,
    })
    .from(documents)
    .where(
      and(
        isNull(documents.trashedAt),
        isNotNull(documents.deliveredAt),
        sample ? isNotNull(node) : undefined,
      ),
    );
  return Promise.all([sample ? chat.limit(100) : chat, sample ? docs.limit(100) : docs]);
}

/** 文件字节由文件服务读取。查询建议时无需重复加载这些列表。 */
export async function searchRows(db: Db, q: string) {
  const [[chat, docs], installed, artifacts, people, agents] = await Promise.all([
    searchTextRows(db, [q]),
    db.select().from(skills),
    db
      .select({ item: deliverables, file: files, group: channels.name })
      .from(deliverables)
      .innerJoin(files, eq(deliverables.fileId, files.id))
      .leftJoin(channels, eq(deliverables.channelId, channels.id)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: bots.id, name: bots.name }).from(bots),
  ]);
  return { chat, docs, installed, artifacts, people, agents };
}
