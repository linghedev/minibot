/**
 * 外发草稿只引用真实收件和原任务的回复。查看、决定和投递按同一组条件检查目标，
 * 重新授权或重试任务都不能让已经失效的草稿改用新的接收方。
 */
import { eventOnly, imPlatforms, type Part } from "@minibot/protocol/api";
import { and, desc, eq, exists, inArray, isNotNull, notExists, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  channels,
  chatMembers,
  chatUsers,
  imAccounts,
  imApps,
  imDeliveries,
  imDrafts,
  imInbound,
  imInputs,
  imPlaces,
  messages,
  runs,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

const writable = imPlatforms.filter((platform) => platform !== "a2a" && !eventOnly(platform));

/** 调用编号在一次任务里只对应一份草稿，重发不能覆盖成员已经修改过的正文。 */
export async function insertDraft(db: Executor, values: typeof imDrafts.$inferInsert) {
  const [row] = await db
    .insert(imDrafts)
    .values(values)
    .onConflictDoNothing()
    .returning({ id: imDrafts.id });
  if (!row) throw new AppError("conflict", "这一步已有外发草稿，请查看原消息");
  return row;
}

/** 重启时完整恢复已写库的卡片。任务和调用编号联合唯一，调用方按步骤 id 替换流式存盘的旧段落。 */
export async function interruptedDrafts(
  db: Executor,
  runId: string,
): Promise<(Extract<Part, { kind: "tool" }> & { imDraft: { id: string } })[]> {
  const rows = await db
    .select({ id: imDrafts.id, callId: imDrafts.callId })
    .from(imDrafts)
    .where(eq(imDrafts.runId, runId))
    .orderBy(imDrafts.createdAt, imDrafts.id);
  return rows.map(({ id, callId }) => ({
    kind: "tool",
    id: callId,
    tool: "im",
    target: "draft",
    state: "ok",
    imDraft: { id },
  }));
}

// 网页任务可以从列表选择目标。若有聊天软件的输入，原收件必须仍在这次任务的输入里。
function eligible(db: Executor, id?: string) {
  const inputs = and(eq(imInputs.runId, runs.id), isNotNull(imInputs.placeId));
  return db
    .select({
      id: imDrafts.id,
      state: imDrafts.state,
      origin: imInbound.messageId,
    })
    .from(imDrafts)
    .innerJoin(messages, eq(messages.id, imDrafts.messageId))
    .innerJoin(runs, eq(runs.id, imDrafts.runId))
    .innerJoin(channels, eq(channels.id, runs.channelId))
    .innerJoin(imApps, eq(imApps.botId, runs.botId))
    .innerJoin(imInbound, eq(imInbound.id, imDrafts.eventId))
    .innerJoin(imAccounts, eq(imAccounts.id, imInbound.accountId))
    .innerJoin(imPlaces, and(eq(imPlaces.id, imInbound.placeId), eq(imPlaces.appId, imApps.id)))
    .where(
      and(
        id === undefined ? eq(imDrafts.state, "pending") : eq(imDrafts.id, id),
        eq(messages.runId, runs.id),
        eq(messages.channelId, runs.channelId),
        sql`${runs.origin}->>'kind' in ('member', 'mixed')`,
        sql`${messages.reference}->'author'->>'kind' = 'member'`,
        or(
          eq(runs.status, "running"),
          and(
            eq(runs.status, "succeeded"),
            // 结束前工具可能中断，不能把没有卡片的记录列入待处理。
            sql`${messages.parts} @> jsonb_build_array(jsonb_build_object('imDraft', jsonb_build_object('id', ${imDrafts.id})))`,
          ),
        ),
        or(
          isNotNull(channels.botId),
          eq(channels.restrictBots, false),
          exists(
            db
              .select({ id: chatMembers.botId })
              .from(chatMembers)
              .where(
                and(eq(chatMembers.channelId, channels.id), eq(chatMembers.botId, runs.botId)),
              ),
          ),
        ),
        inArray(imApps.platform, writable),
        isNotNull(imApps.credentials),
        eq(imApps.version, imInbound.version),
        isNotNull(imInbound.messageId),
        eq(imPlaces.approved, true),
        eq(imPlaces.approvalRevision, imDrafts.approvalRevision),
        or(eq(imPlaces.group, true), eq(imPlaces.accountId, imAccounts.id)),
        or(
          notExists(db.select({ id: imInputs.messageId }).from(imInputs).where(inputs)),
          exists(
            db
              .select({ id: imInputs.messageId })
              .from(imInputs)
              .where(and(inputs, eq(imInputs.messageId, imInbound.messageId))),
          ),
        ),
      ),
    );
}

/** 决定时锁住原任务、会话、接入和绑定直到入队事务提交。普通检查不持锁。 */
export async function currentDraft(db: Executor, id: string, lock = false) {
  const query = eligible(db, id);
  // 断开接入会先撤回账号，再级联清除收件中的绑定。只按这个顺序锁定授权，不反过来锁收件。
  return (
    await (lock
      ? query.for("share", { of: [messages, runs, channels, imApps, imAccounts, imPlaces] })
      : query)
  )[0];
}

/** 待确认要有有效授权。已确认的投递即使任务中断或授权被撤回，仍需核对失败或不明的结果。 */
export async function pendingDrafts(db: Executor) {
  const pending = eligible(db).as("pending_drafts");
  return db
    .select({
      id: imDrafts.id,
      botId: runs.botId,
      chatId: runs.channelId,
      messageId: imDrafts.messageId,
      name: imDrafts.name,
      createdAt: imDrafts.createdAt,
      decidedAt: imDrafts.decidedAt,
      delivery: imDeliveries.state,
    })
    .from(imDrafts)
    .innerJoin(runs, eq(runs.id, imDrafts.runId))
    .leftJoin(pending, eq(pending.id, imDrafts.id))
    .leftJoin(imDeliveries, eq(imDeliveries.draftId, imDrafts.id))
    .where(
      or(
        isNotNull(pending.id),
        and(
          eq(imDrafts.state, "confirmed"),
          inArray(imDeliveries.state, ["queued", "sending", "retry", "failed", "unknown"]),
        ),
      ),
    )
    .orderBy(desc(sql`coalesce(${imDrafts.decidedAt}, ${imDrafts.createdAt})`), imDrafts.id);
}

/** 只返回草稿的显示信息和实际投递回执。群聊旁观者可以查看，加入后才能操作。 */
export async function findDraft(db: Executor, id: string, memberId: string) {
  const listed = db
    .select({ id: chatUsers.userId })
    .from(chatUsers)
    .where(and(eq(chatUsers.channelId, channels.id), eq(chatUsers.userId, memberId)));
  const [row] = await db
    .select({
      draft: imDrafts,
      target: imPlaces.id,
      platform: imApps.platform,
      delivery: imDeliveries,
      current: sql<boolean>`${exists(eligible(db, id))}`,
      participant: sql<boolean>`${channels.botId} is not null or ${channels.restrictUsers} = ${exists(listed)}`,
    })
    .from(imDrafts)
    .innerJoin(messages, eq(messages.id, imDrafts.messageId))
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .innerJoin(imInbound, eq(imInbound.id, imDrafts.eventId))
    .innerJoin(imPlaces, eq(imPlaces.id, imInbound.placeId))
    .innerJoin(imApps, eq(imApps.id, imPlaces.appId))
    .leftJoin(imDeliveries, eq(imDeliveries.draftId, imDrafts.id))
    .where(eq(imDrafts.id, id));
  if (!row) throw new AppError("not-found", "没有这份外发草稿");
  return row;
}

/** 先取得草稿锁，再查当前版本。等待其他窗口提交的请求只能看到已经提交的新状态。 */
export async function lockDraft(db: Executor, id: string) {
  const [draft] = await db.select().from(imDrafts).where(eq(imDrafts.id, id)).for("update");
  if (!draft) throw new AppError("not-found", "没有这份外发草稿");
  return draft;
}

/** 仅供持有草稿锁的事务使用。任何操作都使旧窗口的版本失效。 */
export async function changeDraft(
  db: Executor,
  id: string,
  changes:
    | { text: string }
    | { state: "cancelled" | "confirmed"; decidedBy: string; decidedAt: Date },
) {
  await db
    .update(imDrafts)
    .set({ ...changes, revision: sql`${imDrafts.revision} + 1` })
    .where(eq(imDrafts.id, id));
}

/** 已经起草的任务不能又用直接发送或原路回复把未确认的内容发到同一目标。 */
export async function hasDraft(db: Executor, runId: string, placeId: string) {
  const [row] = await db
    .select({ id: imDrafts.id })
    .from(imDrafts)
    .innerJoin(imInbound, eq(imInbound.id, imDrafts.eventId))
    .where(and(eq(imDrafts.runId, runId), eq(imInbound.placeId, placeId)))
    .limit(1);
  return !!row;
}
