/** 缺陷只保存消息编号，查询时从对话表区分群聊和 Bot 对话。 */
import type { CreateBug, UpdateBug } from "@minibot/protocol/api";
import { and, desc, eq } from "drizzle-orm";
import { type Db, pgErrorCode } from "#core/db/client.ts";
import { bugs, messages, channels } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 最近有变动的记录排在最前。 */
export function listBugs(db: Db) {
  return db
    .select({ bug: bugs, chatId: channels.id, botId: channels.botId })
    .from(bugs)
    .leftJoin(messages, eq(messages.id, bugs.messageId))
    .leftJoin(channels, eq(channels.id, messages.channelId))
    .orderBy(desc(bugs.updatedAt), bugs.id);
}

/** 版本比较和更新在同一条语句里完成。 */
export async function saveBug(
  db: Db,
  change: { id: string; body: UpdateBug } | { body: CreateBug },
) {
  try {
    if ("id" in change) {
      const { revision, ...fields } = change.body;
      const [row] = await db
        .update(bugs)
        .set({ ...fields, revision: revision + 1, updatedAt: new Date() })
        .where(and(eq(bugs.id, change.id), eq(bugs.revision, revision)))
        .returning({ id: bugs.id });
      if (!row) throw new AppError("conflict", "缺陷已变更，请重新打开后编辑");
    } else await db.insert(bugs).values(change.body);
  } catch (error) {
    if (pgErrorCode(error) === "23503") throw new AppError("invalid", "负责人或原消息已不存在");
    throw error;
  }
}
