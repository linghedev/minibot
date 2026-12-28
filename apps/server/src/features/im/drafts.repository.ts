/** 草稿与发送回执按逻辑键关联。处理前锁住原稿，避免两个成员同时通过。 */
import { and, desc, eq, inArray, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  runs,
  draftPolicies as policies,
  outboundDrafts as drafts,
  documents,
  imDeliveries,
} from "#core/db/schema/index.ts";
import type { DraftPolicy } from "@minibot/protocol/api";

/** 发送快照仅供服务端重放。 */
export type Row = typeof drafts.$inferSelect;
/** 读取当前 Bot 的偏好。 */
export async function readPolicy(db: Executor, id: string) {
  return (await db.select().from(policies).where(eq(policies.botId, id)))[0]?.policy;
}
/** 首次设置与修改共用一次写入。 */
export async function configure(db: Executor, botId: string, policy: DraftPolicy) {
  await db
    .insert(policies)
    .values({ botId, policy })
    .onConflictDoUpdate({ target: policies.botId, set: { policy } });
}
/** 重写固定派给原 Bot，避免正文里的提及唤醒其他 Bot。 */
export async function privateChat(db: Executor, id: string) {
  return (await db.select({ id: channels.id }).from(channels).where(eq(channels.botId, id)))[0]?.id;
}
/** 保存起草时的来源与署名。 */
export async function origin(db: Executor, runId: string) {
  return (
    await db
      .select({ botName: bots.name, botId: bots.id, chatId: channels.id, chatName: channels.name })
      .from(runs)
      .innerJoin(channels, eq(runs.channelId, channels.id))
      .innerJoin(bots, eq(bots.id, runs.botId))
      .where(eq(runs.id, runId))
  )[0];
}
/** 文档版本用于通过时检查是否还有其他改动。 */
export async function document(db: Executor, id: string) {
  return (await db.select().from(documents).where(eq(documents.id, id)))[0];
}
/** 同一次工具调用只能生成一份草稿。 */
export async function insert(db: Executor, item: typeof drafts.$inferInsert) {
  await db.insert(drafts).values(item).onConflictDoNothing();
}
/** 主动通知即使已丢弃，也不能再由任务收尾补发。 */
export async function explicit(db: Executor, runId: string, placeId: string) {
  return (
    await db
      .select({ id: drafts.id })
      .from(drafts)
      .where(and(eq(drafts.runId, runId), eq(drafts.placeId, placeId), eq(drafts.kind, "notice")))
      .limit(1)
  )[0];
}
/** 锁持续到本次操作提交。 */
export async function lock(db: Executor, id: string) {
  return (await db.select().from(drafts).where(eq(drafts.id, id)).for("update"))[0];
}
/** 只匹配仍在等待当前会话的草稿。 */
export async function rewriting(db: Executor, session: string) {
  return (await db.select().from(drafts).where(eq(drafts.rewrite, session)).for("update"))[0];
}
/** 正文、版本及归档状态同时更新。 */
export async function update(db: Executor, row: Row) {
  await db
    .update(drafts)
    .set({
      text: row.text,
      state: row.state,
      history: row.history,
      rewrite: row.rewrite,
      deliveries: row.deliveries,
    })
    .where(eq(drafts.id, row.id));
}
/** 仅查草稿关联的发送结果。 */
export async function list(db: Executor) {
  const rows = await db.select().from(drafts).orderBy(desc(drafts.createdAt));
  const settings = await db
    .select({ id: bots.id, name: bots.name, policy: policies.policy })
    .from(bots)
    .leftJoin(policies, eq(bots.id, policies.botId))
    .orderBy(bots.createdAt);
  const keys = rows.flatMap((r) => (r.state === "approved" ? r.deliveries.map((d) => d.key) : []));
  const receipts = keys.length
    ? await db
        .select({ key: imDeliveries.key, state: imDeliveries.state, reason: imDeliveries.reason })
        .from(imDeliveries)
        .where(inArray(imDeliveries.key, keys))
    : [];
  return { rows, settings, receipts };
}
/** 每次发送或补发都追加记录，平台回执变化不覆盖之前的失败原因。 */
export async function trace(
  db: Executor,
  row: typeof imDeliveries.$inferSelect,
  event: import("@minibot/protocol/api").DraftEvent,
) {
  if (!row.runId || !(row.kind === "reply" || row.kind === "explicit")) return;
  await db
    .update(drafts)
    .set({ history: sql`${drafts.history} || ${JSON.stringify([event])}::jsonb` })
    .where(
      and(
        eq(drafts.runId, row.runId),
        eq(drafts.placeId, row.placeId),
        eq(drafts.state, "approved"),
        sql`${drafts.deliveries} @> ${JSON.stringify([{ key: row.key }])}::jsonb`,
      ),
    );
}
