/**
 * 平台账号、私聊绑定和内部群审批。所有地址均由适配器提供，接口只使用内部编号。
 * 断开会撤销全部待发授权，保留历史以便成员核对。
 */
import { and, eq, gt, lt, inArray, desc, isNotNull, sql } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import {
  imApps,
  imAccounts,
  imCodes,
  imPlaces,
  imInbound,
  imDeliveries,
  channels,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 安装配置仅供服务端使用。 */
export type Installation = typeof imApps.$inferSelect;
/** 目标包含平台的地址，不能直接返回网页。 */
export type Place = typeof imPlaces.$inferSelect;

function conflict(error: unknown): never {
  if (pgErrorCode(error) === "23505")
    throw new AppError("conflict", "该平台账号已经接入，请先断开原连接");
  if (pgErrorCode(error) === "23503") throw new AppError("not-found", "Bot 或成员已移除");
  throw error;
}

/** 重连同一账号才保留游标。更换身份时必须先断开原连接。 */
export async function saveApp(db: Executor, values: typeof imApps.$inferInsert) {
  const old = (
    await db
      .select()
      .from(imApps)
      .where(
        and(
          eq(imApps.botId, values.botId),
          eq(imApps.platform, values.platform),
          isNotNull(imApps.credentials),
        ),
      )
      .for("update")
  )[0];
  if (old?.credentials && old.identity !== values.identity)
    throw new AppError("conflict", "请先断开原账号，再接入新账号");
  if (old) {
    await db.delete(imCodes).where(eq(imCodes.appId, old.id));
    const [row] = await db
      .update(imApps)
      .set(values)
      .where(eq(imApps.id, old.id))
      .returning()
      .catch(conflict);
    return row!;
  }
  const [row] = await db.insert(imApps).values(values).returning().catch(conflict);
  return row!;
}
/** 读取安装列表供连接恢复和设置页使用。 */
export async function installations(db: Executor) {
  const rows = await db.select().from(imApps).orderBy(imApps.createdAt);
  return [...new Map(rows.map((r) => [r.botId + ":" + r.platform, r])).values()];
}
/** 找接入的 Bot 主对话，不接受从网页指定对话编号。 */
export async function botChat(db: Executor, botId: string) {
  const [row] = await db
    .select({ id: channels.id })
    .from(channels)
    .where(eq(channels.botId, botId));
  if (!row) throw new AppError("not-found", "没有这个 Bot");
  return row.id;
}
/** 校验安装仍存在；指定版本时同时防止旧连接写入。 */
export async function installation(db: Executor, id: string, version?: string) {
  const [app] = await db
    .select()
    .from(imApps)
    .where(and(eq(imApps.id, id), version ? eq(imApps.version, version) : undefined));
  if (!app?.credentials) throw new AppError("gone", "连接已断开或已更换，请刷新");
  return app;
}
/** 当前版本的长轮询游标，旧请求在换号后不会覆盖新账号。 */
export async function advance(db: Executor, app: Installation, cursor: string) {
  await db
    .update(imApps)
    .set({ cursor })
    .where(and(eq(imApps.id, app.id), eq(imApps.version, app.version)));
}
/** 断开会清除令牌、失效验证码、停发待投递内容。 */
export async function disconnect(db: Executor, id: string, version: string) {
  await db
    .update(imApps)
    .set({ credentials: null, cursor: null, version })
    .where(eq(imApps.id, id));
  await db.delete(imCodes).where(eq(imCodes.appId, id));
  await db.delete(imAccounts).where(eq(imAccounts.scope, id));
  await db
    .update(imInbound)
    .set({ state: "skipped", payload: null })
    .where(
      and(
        eq(imInbound.state, "pending"),
        inArray(
          imInbound.placeId,
          db.select({ id: imPlaces.id }).from(imPlaces).where(eq(imPlaces.appId, id)),
        ),
      ),
    );
  await db.update(imPlaces).set({ approved: false }).where(eq(imPlaces.appId, id));
  await db
    .update(imDeliveries)
    .set({ state: "cancelled", reason: "连接已断开" })
    .where(and(eq(imDeliveries.appId, id), inArray(imDeliveries.state, ["queued", "retry"])));
}
/** 验证码按接入账号及成员轮换。 */
export async function setCode(db: Executor, code: typeof imCodes.$inferInsert) {
  await db.delete(imCodes).where(lt(imCodes.expiresAt, new Date()));
  await db
    .insert(imCodes)
    .values(code)
    .onConflictDoUpdate({
      target: [imCodes.appId, imCodes.memberId],
      set: { hash: code.hash, expiresAt: code.expiresAt },
    })
    .catch(conflict);
}
/** 单次删除和绑定在调用方的同一事务完成，不能抢占别人的身份。 */
export async function redeem(
  db: Executor,
  appId: string,
  scope: string,
  hash: string,
  sender: string,
) {
  const [code] = await db
    .delete(imCodes)
    .where(and(eq(imCodes.appId, appId), eq(imCodes.hash, hash), gt(imCodes.expiresAt, new Date())))
    .returning();
  if (!code) return false;
  const [account] = await db
    .insert(imAccounts)
    .values({ scope, sender, memberId: code.memberId })
    .onConflictDoNothing()
    .returning();
  return !!account;
}
/** 平台指向成员时按完整作用域查找。 */
export async function binding(db: Executor, scope: string, sender: string) {
  return (
    await db
      .select()
      .from(imAccounts)
      .where(and(eq(imAccounts.scope, scope), eq(imAccounts.sender, sender)))
  )[0];
}
/** 撤销本人的私聊地址和有效验证码。 */
export async function unbind(db: Executor, scope: string, memberId: string) {
  await db
    .delete(imAccounts)
    .where(and(eq(imAccounts.scope, scope), eq(imAccounts.memberId, memberId)));
  const where =
    scope === "telegram"
      ? inArray(
          imCodes.appId,
          db.select({ id: imApps.id }).from(imApps).where(eq(imApps.platform, "telegram")),
        )
      : eq(imCodes.appId, scope);
  await db.delete(imCodes).where(and(eq(imCodes.memberId, memberId), where));
}
/** 验证收件只统计当前连接。普通平台按成员核对，通知来源按账号核对。 */
export async function setup(
  db: Executor,
  app: Installation,
  scope: string,
  memberId: string,
  notifications: boolean,
) {
  const appId = app.id;
  const [account] = await db
    .select({ id: imAccounts.id })
    .from(imAccounts)
    .where(and(eq(imAccounts.scope, scope), eq(imAccounts.memberId, memberId)));
  const [last] =
    account || notifications
      ? await db
          .select({ time: imInbound.createdAt })
          .from(imInbound)
          .innerJoin(imPlaces, eq(imPlaces.id, imInbound.placeId))
          .where(
            and(
              eq(imPlaces.appId, appId),
              eq(imInbound.version, app.version),
              notifications
                ? eq(imInbound.state, "notified")
                : eq(imInbound.accountId, account!.id),
              isNotNull(imInbound.messageId),
            ),
          )
          .orderBy(desc(imInbound.createdAt))
          .limit(1)
      : [];
  return {
    bound: !!account,
    last: last?.time,
    places: await db
      .select()
      .from(imPlaces)
      .where(and(eq(imPlaces.appId, appId), eq(imPlaces.group, true))),
  };
}
/** 只有私聊可自动通过；群的批准状态不受消息影响。 */
export async function remember(
  db: Executor,
  values: typeof imPlaces.$inferInsert,
  preserveName = false,
) {
  const [row] = await db
    .insert(imPlaces)
    .values(values)
    .onConflictDoUpdate({
      target: [imPlaces.appId, imPlaces.group, imPlaces.peer, imPlaces.thread],
      set: {
        ...(values.group ? {} : { accountId: values.accountId, approved: true }),
        name: preserveName ? imPlaces.name : values.name,
        topic: values.topic,
      },
    })
    .returning();
  return row!;
}
/** 按内部目的地读取记录，名称不参与查找。 */
export async function place(db: Executor, id: string) {
  const [row] = await db.select().from(imPlaces).where(eq(imPlaces.id, id));
  if (!row) throw new AppError("not-found", "找不到原群或私聊");
  return row;
}
/** 只改已被该 Bot 收到过的群或话题。 */
export async function approve(db: Executor, id: string, approved: boolean) {
  const [row] = await db
    .update(imPlaces)
    .set({
      approved,
      ...(!approved && { approvalRevision: sql`${imPlaces.approvalRevision} + 1` }),
    })
    .where(and(eq(imPlaces.id, id), eq(imPlaces.group, true)))
    .returning();
  if (!row) throw new AppError("not-found", "没有这个群");
  if (!approved)
    await db
      .update(imDeliveries)
      .set({ state: "cancelled", reason: "已停用该群" })
      .where(and(eq(imDeliveries.placeId, id), inArray(imDeliveries.state, ["queued", "retry"])));
}
/** 补查群名称时只更新指定的记录。 */
export async function rename(db: Executor, id: string, name: string) {
  await db.update(imPlaces).set({ name }).where(eq(imPlaces.id, id));
}
