/** 标记按成员和原文去重。查询只返回自己的记录和团队收藏，修改始终带成员条件。 */
import { and, desc, eq, or } from "drizzle-orm";
import type { SaveInput, SavedSource } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import {
  savedItems as saved,
  users,
  channels,
  bots,
  messages,
  deliverables,
  files,
} from "#core/db/schema/index.ts";

/** 摘要使用保存时的群名或 Bot 名称。 */
export async function messageSource(db: Executor, id: string) {
  const [row] = await db
    .select({
      parts: messages.parts,
      chatId: channels.id,
      botId: channels.botId,
      name: channels.name,
      botName: bots.name,
    })
    .from(messages)
    .innerJoin(channels, eq(messages.channelId, channels.id))
    .leftJoin(bots, eq(channels.botId, bots.id))
    .where(eq(messages.id, id));
  return row;
}
/** 只允许收藏已交付的文件。 */
export async function fileSource(db: Executor, id: string) {
  const [row] = await db
    .select({
      title: files.name,
      source: deliverables.botName,
      chatId: channels.id,
      botId: channels.botId,
      messageId: deliverables.messageId,
    })
    .from(deliverables)
    .innerJoin(files, eq(files.id, deliverables.fileId))
    .leftJoin(channels, eq(deliverables.channelId, channels.id))
    .where(eq(files.id, id));
  return row;
}
/** 修改备注和分享范围保留原始时间与处理状态。 */
export async function save(db: Executor, ownerId: string, input: SaveInput, summary: SavedSource) {
  const { mode, note } = input;
  await db
    .insert(saved)
    .values({ ...input, ownerId, summary })
    .onConflictDoUpdate({ target: [saved.ownerId, saved.target], set: { mode, note, summary } });
}
/** 成员改名后显示最新的署名。 */
export async function list(db: Executor, ownerId: string) {
  return db
    .select({ item: saved, owner: users.name })
    .from(saved)
    .innerJoin(users, eq(users.id, saved.ownerId))
    .where(or(eq(saved.ownerId, ownerId), eq(saved.mode, "team")))
    .orderBy(desc(saved.createdAt), desc(saved.id));
}
/** 省略状态表示移除标记，返回是否匹配当前成员的记录。 */
export async function change(db: Executor, ownerId: string, id: string, done?: boolean) {
  const query = done === undefined ? db.delete(saved) : db.update(saved).set({ done });
  return (
    (await query.where(and(eq(saved.ownerId, ownerId), eq(saved.id, id))).returning()).length > 0
  );
}
