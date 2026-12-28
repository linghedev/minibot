/**
 * 两种协作共用交接记录。接收任务、公开请求和交接记录一起提交；
 * 跟进任务或无法跟进的提示也在同一事务里领取该次分工的全部回报。
 */
import { and, desc, eq, inArray, isNotNull, isNull, notInArray, or, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { handoffs, imInputs, messages, runs, users } from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";
import { type MessageRow, position } from "./messages.repository.ts";

/** 一次已接受的分工。同步分派没有单独的请求消息。 */
export type Handoff = typeof handoffs.$inferSelect;

/** 无论同事是否已结束，都保留分工用于重连去重。 */
export function handoffsOf(db: Executor, parentId: string) {
  return db.select().from(handoffs).where(eq(handoffs.parentId, parentId));
}

/** 汇总消息引用最后一位同事的回复。只有发起原请求的成员可以直接续问这次汇总。 */
export async function reportForMember(
  db: Executor,
  parentId: string,
  reportRunId: string,
  memberId: string,
) {
  const [hit] = await db
    .select({ id: handoffs.triggerId })
    .from(handoffs)
    .innerJoin(messages, eq(messages.id, handoffs.triggerId))
    .where(
      and(
        eq(handoffs.parentId, parentId),
        eq(handoffs.reportRunId, reportRunId),
        eq(messages.authorKind, "member"),
        eq(messages.authorId, memberId),
      ),
    )
    .limit(1);
  return !!hit;
}

/** 与接收任务同事务。冲突时整笔回滚，不留下第二条请求或回复。 */
export async function insertHandoff(tx: Executor, values: typeof handoffs.$inferInsert) {
  const [inserted] = await tx.insert(handoffs).values(values).onConflictDoNothing().returning();
  if (!inserted) throw new AppError("conflict", "这次请求已经交给同事处理");
  return inserted;
}

/** 只认由这个任务实际接收、发件人在团队里仍有账号的原始成员消息。 */
export async function originalRequest(db: Executor, parentId: string, triggerId: string) {
  const [row] = await db
    .select({ message: messages, name: users.name })
    .from(imInputs)
    .innerJoin(messages, eq(imInputs.messageId, messages.id))
    .innerJoin(users, eq(messages.authorId, users.id))
    .where(
      and(
        eq(imInputs.runId, parentId),
        eq(imInputs.messageId, triggerId),
        eq(messages.authorKind, "member"),
        isNull(imInputs.delivery),
        isNull(imInputs.placeId),
        isNull(messages.source),
      ),
    );
  return row;
}

/** 直接接收或经同事转交过同一条成员消息都算接手，插话不必等到执行回执。 */
export async function alreadyReceived(
  db: Executor,
  chatId: string,
  parentId: string,
  botId: string,
) {
  const inputs = db
    .select({ id: imInputs.messageId })
    .from(imInputs)
    .innerJoin(messages, eq(messages.id, imInputs.messageId))
    .where(and(eq(imInputs.runId, parentId), eq(messages.authorKind, "member")));
  // 同一条群消息可能给一个 Bot 开新任务、给另一个 Bot 插话，两次分派的原请求编号不同。
  const senders = db
    .select({ id: handoffs.parentId })
    .from(handoffs)
    .where(and(eq(handoffs.channelId, chatId), eq(handoffs.botId, botId)));
  const [hit] = await db
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(imInputs, eq(imInputs.runId, runs.id))
    .where(
      and(
        eq(runs.channelId, chatId),
        or(eq(runs.botId, botId), inArray(runs.id, senders)),
        inArray(imInputs.messageId, inputs),
      ),
    )
    .limit(1);
  return !!hit;
}

/** 先取本任务的插话和引用，剩余空间才给未点名、未派发的发言。返回顺序与群里相同。 */
export function memberAdditions(
  db: Executor,
  parentId: string,
  triggerId: string,
  reply: MessageRow,
  assignments: Handoff[],
  limit: number,
) {
  const chatId = reply.channelId;
  const inputs = db
    .select({ id: imInputs.messageId })
    .from(imInputs)
    .where(eq(imInputs.runId, parentId));
  const delivered = db
    .select({ id: imInputs.messageId })
    .from(imInputs)
    .innerJoin(runs, eq(imInputs.runId, runs.id))
    .where(eq(runs.channelId, chatId));
  const quote = sql<string>`${messages.reference}->>'id'`;
  const thread = [
    reply.id,
    ...assignments.flatMap((item) =>
      item.requestId ? [item.requestId, item.messageId] : [item.messageId],
    ),
  ];
  const participants = [reply.authorId, ...assignments.map((item) => item.botId)];
  const direct = isNotNull(imInputs.runId);
  const linked = sql<boolean>`(${direct} or ${messages.reference} is not null)`;
  const additions = db
    .select({
      id: messages.id,
      createdAt: messages.createdAt,
      parts: messages.parts,
      reference: messages.reference,
      name: users.name,
      direct: direct.as("direct"),
    })
    .from(messages)
    .leftJoin(users, eq(users.id, messages.authorId))
    .leftJoin(imInputs, and(eq(imInputs.runId, parentId), eq(imInputs.messageId, messages.id)))
    .where(
      and(
        eq(messages.channelId, chatId),
        eq(messages.authorKind, "member"),
        isNull(messages.source),
        position(">", triggerId),
        or(isNull(messages.reference), inArray(quote, thread), inArray(quote, inputs)),
        // 引用本任务但明确另找其他人的消息也排除。无法识别的 @ 称呼与群聊接话规则一致。
        or(
          direct,
          and(
            isNotNull(messages.reference),
            or(
              ...participants.map(
                (id) =>
                  sql`${messages.mentions} @> ${JSON.stringify([{ kind: "bot", id }])}::jsonb`,
              ),
            ),
          ),
          and(
            isNull(messages.mentions),
            sql`coalesce(${messages.parts}->0->>'text','') !~ '(^|[^A-Za-z0-9._-])@[^[:space:]@]'`,
            or(isNotNull(messages.reference), notInArray(messages.id, delivered)),
          ),
        ),
      ),
    )
    .orderBy(desc(linked), desc(messages.createdAt), desc(messages.id))
    .limit(limit)
    .as("additions");
  return db.select().from(additions).orderBy(additions.createdAt, additions.id);
}

const pending = and(
  eq(handoffs.reportBack, true),
  isNull(handoffs.reportRunId),
  isNull(handoffs.reportError),
);

/** 重启时检查全部待跟进任务，成员变动时仅检查本群。 */
export function pendingParents(db: Executor, chatId?: string) {
  return db
    .selectDistinct({ parentId: handoffs.parentId })
    .from(handoffs)
    .where(and(pending, chatId ? eq(handoffs.channelId, chatId) : undefined));
}

/** 只能领取一次。返回实际领取的条数，调用方核对数量，避免只汇总部分结果。 */
export async function claimReports(
  tx: Executor,
  parentId: string,
  outcome: { reportRunId: string } | { reportError: string },
) {
  const rows = await tx
    .update(handoffs)
    .set(outcome)
    .where(and(eq(handoffs.parentId, parentId), pending))
    .returning({ runId: handoffs.runId });
  return rows.length;
}
