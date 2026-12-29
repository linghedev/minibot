/** 网页端对话全队共享。只取正文段、资料库已交付的文档和成果、已安装的技能，排除工具参数和草案。 */
import { and, desc, eq, isNotNull, isNull, or, sql, type SQL } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import { position } from "#features/chats/messages.repository.ts";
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

/** 多取一条判断下一页。只按消息游标翻页，不重新读取其它类型的命中。 */
export const MESSAGE_PAGE_SIZE = 50;

/** 按字面搜索正文。在数据库内截取命中位置附近的文字，避免把大段正文带回进程。 */
export async function searchTextRows(db: Db, terms: string[], sample = false, before?: string) {
  const matches = (value: SQL) =>
    or(...terms.map((term) => sql`strpos(lower(${value}),lower(${term}))>0`));
  const excerpt = (value: SQL) => {
    const starts = terms.map((term) => sql`nullif(strpos(lower(${value}),lower(${term})),0)`);
    return sql`substr(${value}, greatest(1,least(${sql.join(starts, sql`,`)}) - 25), 192)`;
  };
  const text = sql`p->>'text'`;
  const body = sql<string>`(select ${excerpt(text)} from jsonb_array_elements(${messages.parts}) p where p->>'kind'='text' and ${matches(text)} limit 1)`;
  const value = sql`prop.value`;
  const node = sql<string>`(select ${excerpt(value)} from ${docNodes} cross join lateral jsonb_each_text(${docNodes.node}->'props') prop where ${docNodes.docId}=${documents.id} and prop.key in ('text', 'title', 'label', 'description', 'caption', 'summary') and ${matches(value)} limit 1)`;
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
    .where(and(before ? position("<", before) : undefined, isNotNull(body)))
    .orderBy(desc(messages.createdAt), desc(messages.id))
    .limit(sample ? 100 : MESSAGE_PAGE_SIZE + 1);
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
  return Promise.all([chat, before ? [] : sample ? docs.limit(100) : docs]);
}

/** 文件字节由文件服务读取。查询建议时无需重复加载这些列表。 */
export async function searchRows(db: Db, q: string, before?: string) {
  const [[chat, docs], installed, artifacts, people, agents] = await Promise.all([
    searchTextRows(db, [q], false, before),
    before ? [] : db.select().from(skills),
    before
      ? []
      : db
          .select({ item: deliverables, file: files, group: channels.name })
          .from(deliverables)
          .innerJoin(files, eq(deliverables.fileId, files.id))
          .leftJoin(channels, eq(deliverables.channelId, channels.id)),
    db.select({ id: users.id, name: users.name }).from(users),
    db.select({ id: bots.id, name: bots.name }).from(bots),
  ]);
  return { chat, docs, installed, artifacts, people, agents };
}
