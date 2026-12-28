/**
 * 外部收发与任务输入。派发和完成通过同一个 runs 行锁排序，事务里不访问平台。
 */
import { alias } from "drizzle-orm/pg-core";
import {
  and,
  eq,
  exists,
  notExists,
  ne,
  inArray,
  isNotNull,
  isNull,
  lte,
  desc,
  or,
  sql,
} from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import {
  imApps as apps,
  imAccounts as accounts,
  imPlaces as places,
  imInbound as inbox,
  imDeliveries as outbox,
  imInputs as inputs,
  channels,
  runs,
  messages,
  users,
  deliverables,
  files,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 已入库的发送快照。 */
export type Delivery = typeof outbox.$inferSelect;
/** 新建发送记录时省略由数据库生成的列。 */
export type Draft = typeof outbox.$inferInsert;
/** 重复事件不修改原文。 */
export async function enqueue(db: Executor, event: typeof inbox.$inferInsert) {
  return (
    await db.insert(inbox).values(event).onConflictDoNothing().returning({ id: inbox.id })
  )[0];
}
/** 纯通知没有任务和成员。 */
export async function linkNotice(db: Executor, id: string, messageId: string) {
  await db.update(inbox).set({ messageId }).where(eq(inbox.id, id));
}
/** 每个安装一条消费队列。 */
export async function nextInput(db: Executor, appId: string) {
  return (
    await db
      .select({ event: inbox, place: places, account: accounts })
      .from(inbox)
      .innerJoin(places, eq(places.id, inbox.placeId))
      .leftJoin(accounts, eq(accounts.id, inbox.accountId))
      .where(and(eq(places.appId, appId), eq(inbox.state, "pending")))
      .orderBy(inbox.createdAt, inbox.id)
      .limit(1)
  )[0];
}
/** 和消息一起提交，只有第一次可以得到消息。 */
export async function linkInput(db: Executor, id: string, messageId: string) {
  const [row] = await db
    .update(inbox)
    .set({ messageId, payload: null, state: "stored" })
    .where(and(eq(inbox.id, id), eq(inbox.state, "pending"), isNotNull(inbox.accountId)))
    .returning({ id: inbox.id });
  if (!row) throw new AppError("conflict", "消息已处理或成员已解绑");
}
/** 跳过后清掉暂存的正文。 */
export async function discard(db: Executor, id: string) {
  await db
    .update(inbox)
    .set({ state: "skipped", payload: null })
    .where(and(eq(inbox.id, id), eq(inbox.state, "pending")));
}
/** 引用只能指向同一目的地的消息。 */
export async function quoteId(db: Executor, placeId: string, id: string) {
  const [input] = await db
    .select({ id: inbox.messageId })
    .from(inbox)
    .where(and(eq(inbox.placeId, placeId), eq(inbox.externalId, id)));
  if (input?.id) return input.id;
  const [output] = await db
    .select({ id: outbox.messageId })
    .from(outbox)
    .where(and(eq(outbox.placeId, placeId), eq(outbox.externalId, id), eq(outbox.kind, "reply")))
    .limit(1);
  return output?.id ?? undefined;
}
/** 先记录插话再交给 runner。已经结束时另开任务。 */
export async function recordInput(
  db: Executor,
  runId: string,
  messageId: string,
  placeId: string | null,
  steer: boolean,
) {
  if (steer) {
    const [run] = await db
      .select({ status: runs.status })
      .from(runs)
      .where(eq(runs.id, runId))
      .for("update");
    if (run?.status !== "running") return false;
  }
  await db.insert(inputs).values({ runId, messageId, placeId, delivery: steer ? "pending" : null });
  if (placeId)
    await db.update(inbox).set({ state: "dispatched" }).where(eq(inbox.messageId, messageId));
  return true;
}
/** 没有交给工作环境的插话不能把旧任务的结果发往这条消息的来源。仅撤回本次未发送的登记。 */
export async function releaseInput(db: Executor, runId: string, messageId: string) {
  const [removed] = await db
    .delete(inputs)
    .where(
      and(eq(inputs.runId, runId), eq(inputs.messageId, messageId), eq(inputs.delivery, "pending")),
    )
    .returning({ placeId: inputs.placeId });
  if (removed?.placeId)
    await db
      .update(inbox)
      .set({ state: "stored" })
      .where(and(eq(inbox.messageId, messageId), eq(inbox.state, "dispatched")));
}

/** 包含网页在内的全部任务来源。 */
export async function sources(db: Executor, runId: string) {
  return db
    .select({ input: inputs, event: inbox, place: places, app: apps })
    .from(inputs)
    .leftJoin(places, eq(places.id, inputs.placeId))
    .leftJoin(inbox, and(eq(inbox.messageId, inputs.messageId), eq(inbox.placeId, inputs.placeId)))
    .leftJoin(apps, eq(apps.id, places.appId))
    .where(eq(inputs.runId, runId));
}
/** 原路回复只信服务器记录的目标。 */
export async function origin(db: Executor, messageId: string) {
  return (
    await db
      .select({ event: inbox, place: places, app: apps })
      .from(inbox)
      .innerJoin(places, eq(places.id, inbox.placeId))
      .innerJoin(apps, eq(apps.id, places.appId))
      .where(eq(inbox.messageId, messageId))
  )[0];
}
/** 没有执行时也关联原收件。 */
export async function notified(db: Executor, messageId: string) {
  await db.update(inbox).set({ state: "notified" }).where(eq(inbox.messageId, messageId));
}
/** 已存到网页但没开始任务的收件。 */
export async function stored(db: Executor) {
  return db.select({ id: inbox.messageId }).from(inbox).where(eq(inbox.state, "stored"));
}
/** 同一逻辑输出只插入一次。 */
export async function schedule(db: Executor, item: Draft) {
  const [created] = await db
    .insert(outbox)
    .values(item)
    .onConflictDoNothing()
    .returning({ id: outbox.id });
  if (!created) {
    const [old] = await db.select().from(outbox).where(eq(outbox.key, item.key));
    if (
      old?.text !== item.text ||
      old?.placeId !== item.placeId ||
      old?.draftId !== (item.draftId ?? null) ||
      old?.fileId !== (item.fileId ?? null)
    )
      throw new AppError("conflict", "发送内容已经变化，请重新确认");
  }
}
/** 查看目标是否有指定答复。 */
export async function hasExplicit(db: Executor, runId: string, placeId: string) {
  return !!(
    await db
      .select({ id: outbox.id })
      .from(outbox)
      .where(and(eq(outbox.runId, runId), eq(outbox.placeId, placeId), eq(outbox.kind, "explicit")))
      .limit(1)
  )[0];
}
/** 只取直接外发的第一张回执编号。文字与附件可能分两次投递，草稿有自己的步骤。 */
export async function directDeliveryId(db: Executor, runId: string) {
  const [row] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(and(eq(outbox.runId, runId), eq(outbox.kind, "explicit"), isNull(outbox.draftId)))
    .orderBy(outbox.createdAt, outbox.id)
    .limit(1);
  return row?.id;
}

/** 同一目标的分片按排队顺序投递。某个目标退避时，其他会话仍可继续。 */
export async function claim(db: Executor, appId: string) {
  const before = alias(outbox, "before_delivery");
  const pending = db
    .select({ id: before.id })
    .from(before)
    .where(
      and(
        eq(before.placeId, outbox.placeId),
        // 进度通常不阻塞外发，但收尾提示要等同一任务的在途进度拿到平台编号。
        or(
          ne(before.kind, "progress"),
          and(
            eq(before.state, "sending"),
            eq(before.runId, outbox.runId),
            eq(outbox.kind, "status"),
          ),
        ),
        inArray(before.state, ["queued", "retry", "sending"]),
        sql`(${before.createdAt}, ${before.key}) < (${outbox.createdAt}, ${outbox.key})`,
      ),
    );
  const [next] = await db
    .select({ id: outbox.id })
    .from(outbox)
    .where(
      and(
        eq(outbox.appId, appId),
        inArray(outbox.state, ["queued", "retry"]),
        lte(outbox.nextAt, new Date()),
        notExists(pending),
      ),
    )
    .orderBy(outbox.createdAt, outbox.key)
    .limit(1)
    .for("update", { skipLocked: true });
  if (!next) return;
  return (
    await db
      .update(outbox)
      .set({ state: "sending", attempts: sql<number>`${outbox.attempts} + 1` })
      .where(eq(outbox.id, next.id))
      .returning()
  )[0];
}
/** 文件下载期间成员可能解绑或群可能停用，发给平台前重新关联有效授权。 */
export async function authorizedPlace(db: Executor, id: string, version: string) {
  const running = db
    .select({ id: runs.id })
    .from(runs)
    .where(and(eq(runs.id, outbox.runId), eq(runs.status, "running")));
  const [row] = await db
    .select({ place: places })
    .from(outbox)
    .innerJoin(apps, eq(apps.id, outbox.appId))
    .innerJoin(places, eq(places.id, outbox.placeId))
    .innerJoin(accounts, eq(accounts.id, outbox.accountId))
    .where(
      and(
        eq(outbox.id, id),
        eq(outbox.state, "sending"),
        // 进度被限流的回执可能晚于任务结束，不能在收尾提示之后又发出「正在处理」。
        or(ne(outbox.kind, "progress"), exists(running)),
        eq(apps.version, version),
        eq(outbox.version, version),
        isNotNull(apps.credentials),
        eq(places.approved, true),
      ),
    );
  return row?.place;
}
/** 只能停止相同账号实际发出去的那张卡片对应的任务。 */
export async function stoppable(
  db: Executor,
  appId: string,
  version: string,
  id: string,
  peer: string,
  externalId: string,
  accountId: string,
) {
  const [row] = await db
    .select({ runId: runs.id, placeId: places.id })
    .from(outbox)
    .innerJoin(places, eq(places.id, outbox.placeId))
    .innerJoin(runs, eq(runs.id, outbox.runId))
    .where(
      and(
        eq(outbox.id, id),
        eq(outbox.appId, appId),
        eq(outbox.version, version),
        eq(places.peer, peer),
        eq(places.approved, true),
        eq(outbox.accountId, accountId),
        eq(outbox.externalId, externalId),
        eq(outbox.kind, "progress"),
        eq(outbox.state, "sent"),
        eq(runs.status, "running"),
      ),
    );
  return row;
}
/** 取进度消息编号，用最终正文替换。 */
export async function progress(db: Executor, runId: string, placeId: string) {
  const [row] = await db
    .select({ id: outbox.externalId })
    .from(outbox)
    .where(
      and(
        eq(outbox.runId, runId),
        eq(outbox.placeId, placeId),
        eq(outbox.kind, "progress"),
        eq(outbox.state, "sent"),
      ),
    )
    .limit(1);
  return row?.id ?? undefined;
}
/** 只更新仍由当前发送者持有的记录。 */
export async function result(
  db: Executor,
  id: string,
  values: Partial<Pick<Delivery, "state" | "reason" | "externalId" | "nextAt">>,
) {
  await db
    .update(outbox)
    .set(values)
    .where(and(eq(outbox.id, id), eq(outbox.state, "sending")));
}
/** 任务已结束时不再发送等候中的进度。 */
export async function endProgress(db: Executor, runId: string) {
  await db
    .delete(outbox)
    .where(
      and(
        eq(outbox.runId, runId),
        eq(outbox.kind, "progress"),
        inArray(outbox.state, ["queued", "retry"]),
      ),
    );
}
/** 重启后不假定平台没有收到。 */
export async function recover(db: Executor) {
  await db
    .update(outbox)
    .set({ state: "unknown", reason: "发送时服务重启，请核对原会话" })
    .where(eq(outbox.state, "sending"));
  await db
    .delete(outbox)
    .where(and(eq(outbox.kind, "progress"), inArray(outbox.state, ["queued", "retry"])));
}
/** 核对后补发原分片。草稿只能经成员确认领取一次，结果未知时由成员去原会话核对。 */
export async function retry(db: Executor, id: string) {
  const [row] = await db
    .update(outbox)
    .set({ state: "queued", reason: null, nextAt: new Date() })
    .where(
      and(eq(outbox.id, id), isNull(outbox.draftId), inArray(outbox.state, ["failed", "unknown"])),
    )
    .returning();
  if (!row) throw new AppError("conflict", "这条记录不能补发，请刷新");
  return row;
}
/** 最近的发送记录。 */
export async function receipts(db: Executor, botId: string) {
  return db
    .select({ row: outbox })
    .from(outbox)
    .innerJoin(apps, eq(apps.id, outbox.appId))
    .where(eq(apps.botId, botId))
    .orderBy(desc(outbox.createdAt), outbox.key)
    .limit(250);
}
/** 只查询外部实际往来。 */
export async function history(db: Executor, placeId: string) {
  const [target] = await db.select().from(places).where(eq(places.id, placeId));
  if (!target) throw new AppError("not-found", "没有这个聊天地址");
  const related = db
    .select({ id: places.id })
    .from(places)
    .where(
      and(
        eq(places.appId, target.appId),
        eq(places.peer, target.peer),
        eq(places.group, target.group),
      ),
    );
  const incoming = await db
    .select({ message: messages, name: users.name })
    .from(inbox)
    .innerJoin(messages, eq(messages.id, inbox.messageId))
    .leftJoin(users, eq(users.id, messages.authorId))
    .where(inArray(inbox.placeId, related))
    .orderBy(desc(messages.createdAt))
    .limit(100);
  const outgoing = await db
    .select()
    .from(outbox)
    .where(inArray(outbox.placeId, related))
    .orderBy(desc(outbox.createdAt), outbox.key)
    .limit(100);
  return { incoming, outgoing };
}
/** 持有任务行锁到发送记录提交为止，和结束、插话按相同次序串行。 */
export async function lockReply(db: Executor, runId: string, botId: string) {
  const [row] = await db
    .select({ id: messages.id })
    .from(runs)
    .innerJoin(messages, eq(messages.runId, runs.id))
    .where(
      and(
        eq(runs.id, runId),
        eq(runs.botId, botId),
        eq(runs.status, "running"),
        sql`${runs.origin}->>'kind' IS DISTINCT FROM 'delegated'`,
      ),
    )
    .for("update", { of: runs });
  if (!row) throw new AppError("conflict", "任务已结束");
  return row.id;
}
/** 只有已经收到过可回复消息的 Bot 才需要主动发送工具。 */
export async function available(db: Executor, botId: string) {
  const [row] = await db
    .select({ id: places.id })
    .from(places)
    .innerJoin(apps, eq(apps.id, places.appId))
    .innerJoin(inbox, eq(inbox.placeId, places.id))
    .where(
      and(
        eq(apps.botId, botId),
        ne(apps.platform, "a2a"),
        isNotNull(apps.credentials),
        eq(places.approved, true),
        eq(inbox.version, apps.version),
        isNotNull(inbox.accountId),
        isNotNull(inbox.messageId),
      ),
    )
    .limit(1);
  return !!row;
}
/** 只返回该 Bot 可用的地址。 */
export async function destinations(db: Executor, botId: string) {
  return db
    .select({ place: places, app: apps, name: users.name })
    .from(places)
    .innerJoin(apps, eq(apps.id, places.appId))
    .leftJoin(accounts, eq(accounts.id, places.accountId))
    .leftJoin(users, eq(users.id, accounts.memberId))
    .where(and(eq(apps.botId, botId), isNotNull(apps.credentials), eq(places.approved, true)));
}
/** 话题必须有原消息供回复。 */
export async function latest(db: Executor, placeId: string, version: string) {
  return (
    await db
      .select()
      .from(inbox)
      .where(
        and(
          eq(inbox.placeId, placeId),
          eq(inbox.version, version),
          isNotNull(inbox.accountId),
          isNotNull(inbox.messageId),
        ),
      )
      .orderBy(desc(inbox.createdAt))
      .limit(1)
  )[0];
}
/** 先限定主对话中收到过本次来源的任务，避免后启动的群协作遮住它。停之前仍要核对全部插话。 */
export async function active(
  db: Executor,
  app: Pick<typeof apps.$inferSelect, "botId" | "version">,
  placeId: string,
  accountId: string,
) {
  const [row] = await db
    .select({ id: runs.id })
    .from(runs)
    .innerJoin(channels, eq(channels.id, runs.channelId))
    .innerJoin(inputs, eq(inputs.runId, runs.id))
    .innerJoin(inbox, and(eq(inbox.messageId, inputs.messageId), eq(inbox.placeId, inputs.placeId)))
    .where(
      and(
        eq(channels.botId, app.botId),
        eq(runs.botId, app.botId),
        eq(runs.status, "running"),
        isNull(runs.fireId),
        eq(inputs.placeId, placeId),
        eq(inbox.accountId, accountId),
        eq(inbox.version, app.version),
      ),
    )
    .orderBy(desc(runs.startedAt), desc(runs.id))
    .limit(1);
  return row?.id;
}
/** 交付文件必须仍属于原任务。 */
export async function artifact(db: Executor, runId: string, fileId: string) {
  return (
    await db
      .select({ id: files.id, name: files.name })
      .from(deliverables)
      .innerJoin(files, eq(files.id, deliverables.fileId))
      .where(and(eq(deliverables.runId, runId), eq(files.id, fileId)))
  )[0];
}
