/** 需求列表和详情共用来源查询，按原消息所属对话区分群聊和 Bot。 */
import type { CreateRequest, UpdateRequest } from "@minibot/protocol/api";
import { and, desc, eq } from "drizzle-orm";
import { pgErrorCode, type Executor } from "#core/db/client.ts";
import { channels, messages, requests } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 不指定编号时按新建时间倒序返回团队需求。 */
export function readRequests(db: Executor, id?: string) {
  return db
    .select({ request: requests, chatId: channels.id, botId: channels.botId })
    .from(requests)
    .leftJoin(messages, eq(requests.messageId, messages.id))
    .leftJoin(channels, eq(messages.channelId, channels.id))
    .where(id === undefined ? undefined : eq(requests.id, id))
    .orderBy(desc(requests.createdAt));
}
/** 消息在收录前被删除时，提示成员重新选择来源。 */
export async function insertRequest(db: Executor, body: CreateRequest) {
  const [row] = await db
    .insert(requests)
    .values(body)
    .returning({ id: requests.id })
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23503") throw new AppError("not-found", "原消息不存在");
      throw error;
    });
  return row!.id;
}
/** 同一版本只允许写入一次。 */
export async function saveRequest(db: Executor, id: string, body: UpdateRequest) {
  const rows = await db
    .update(requests)
    .set({ ...body, version: body.version + 1 })
    .where(and(eq(requests.id, id), eq(requests.version, body.version)))
    .returning({ id: requests.id });
  return rows.length > 0;
}
