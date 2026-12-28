/** 从共享消息记录提及，合并当前成员的技能草案。只返回列表需要的摘要。 */
import { findMentions, type InboxItem, type InboxUpdate } from "@minibot/protocol/api";
import { and, eq, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import type { Executor } from "#core/db/client.ts";
import {
  bots,
  channels,
  inboxMentions,
  messages,
  skillDrafts,
  users,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 名称有歧义时不投递，避免把同名成员或 Bot 的消息分给别人。 */
export async function recordMentions(
  db: Executor,
  messageId: string,
  text: string,
  sender?: string,
) {
  if (!text.includes("@")) return;
  const members = await db.select({ id: users.id, name: users.name }).from(users);
  const names = await db.select({ name: bots.name }).from(bots);
  const candidates = [...members, ...names.map(({ name }) => ({ id: "", name }))];
  const recipients = findMentions(text, candidates).filter((id) => {
    const member = members.find((m) => m.id === id);
    return (
      member &&
      id !== sender &&
      candidates.filter((c) => c.name.toLowerCase() === member.name.toLowerCase()).length === 1
    );
  });
  if (recipients.length)
    await db
      .insert(inboxMentions)
      .values(recipients.map((memberId) => ({ memberId, messageId })))
      .onConflictDoNothing();
}

const direct = alias(bots, "direct");
const source = {
  messageId: messages.id,
  chatId: channels.id,
  botId: channels.botId,
  chatName: sql<string>`coalesce(${channels.name},${direct.name})`,
};

/** 已经作出决定的草案自动归入历史，草案正文仍由原接口读取。 */
export async function listInbox(db: Executor, memberId: string): Promise<InboxItem[]> {
  const mentions = await db
    .select({
      ...source,
      status: inboxMentions.status,
      createdAt: messages.createdAt,
      author: sql<string>`coalesce(${messages.routineName},${users.name},${bots.name},'已移除')`,
      summary: sql<string>`left((select string_agg(part->>'text', ' ') from jsonb_array_elements(${messages.parts}) part where part->>'kind'='text'),240)`,
    })
    .from(inboxMentions)
    .innerJoin(messages, eq(messages.id, inboxMentions.messageId))
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .leftJoin(direct, eq(direct.id, channels.botId))
    .leftJoin(users, and(eq(messages.authorKind, "member"), eq(users.id, messages.authorId)))
    .leftJoin(bots, and(eq(messages.authorKind, "bot"), eq(bots.id, messages.authorId)))
    .where(eq(inboxMentions.memberId, memberId));
  const drafts = await db
    .select({
      ...source,
      id: skillDrafts.id,
      status: skillDrafts.inboxStatus,
      createdAt: skillDrafts.createdAt,
      author: bots.name,
      summary: sql<string>`left(${skillDrafts.name} || ' · ' || ${skillDrafts.description},240)`,
      resolved: sql<boolean>`${skillDrafts.state} <> 'pending'`,
    })
    .from(skillDrafts)
    .innerJoin(messages, eq(messages.runId, skillDrafts.runId))
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .leftJoin(direct, eq(direct.id, channels.botId))
    .innerJoin(bots, eq(bots.id, skillDrafts.botId))
    .where(eq(skillDrafts.memberId, memberId));
  return [
    ...mentions.map((m): InboxItem => ({
      ...m,
      kind: "mention",
      id: m.messageId,
      createdAt: m.createdAt.getTime(),
      resolved: false,
    })),
    ...drafts.map((d): InboxItem => ({
      ...d,
      kind: "draft",
      status: d.resolved ? "done" : d.status,
      createdAt: d.createdAt.getTime(),
    })),
  ].toSorted((a, b) => b.createdAt - a.createdAt);
}

/** 更新条件包含会话成员，找不到和不属于本人一律返回相同错误。 */
export async function updateInbox(
  db: Executor,
  memberId: string,
  id: string,
  { kind, status }: InboxUpdate,
) {
  const rows =
    kind === "mention"
      ? await db
          .update(inboxMentions)
          .set({ status })
          .where(and(eq(inboxMentions.memberId, memberId), eq(inboxMentions.messageId, id)))
          .returning({ id: inboxMentions.messageId })
      : await db
          .update(skillDrafts)
          .set({ inboxStatus: status })
          .where(
            and(
              eq(skillDrafts.memberId, memberId),
              eq(skillDrafts.id, id),
              eq(skillDrafts.state, "pending"),
            ),
          )
          .returning({ id: skillDrafts.id });
  if (!rows.length) throw new AppError("not-found", "没有可处理的事项");
}
