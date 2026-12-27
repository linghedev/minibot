/**
 * 业务请求、回执与规则状态。受理键按团队成员或分享访问者分隔。
 * 只有等待中的请求能被派发一次，领取和终态更新都附带状态前提。
 */
import { and, desc, eq, gte, inArray, isNull, or, sql } from "drizzle-orm";
import type { Receipt } from "@minibot/doc";
import type { Executor } from "#core/db/client.ts";
import { channels, docRequests, docRules, docShares, runs } from "#core/db/schema/index.ts";

/** 服务端保存的请求，包含仅供团队核对的输入和执行者。 */
export type RequestRecord = typeof docRequests.$inferSelect;
const r = docRequests,
  s = docRules;

/** 请求状态机使用的存取操作。web 与 Bot 获取回执时分别选择适当的投影。 */
export const actionRepo = {
  async create(db: Executor, row: typeof r.$inferInsert) {
    return (await db.insert(r).values(row).returning())[0]!;
  },
  async byKey(db: Executor, docId: string, actor: string, key: string) {
    return (
      await db
        .select()
        .from(r)
        .where(and(eq(r.docId, docId), eq(r.actor, actor), eq(r.key, key)))
    )[0];
  },
  async byId(db: Executor, docId: string, id: string) {
    return (
      await db
        .select()
        .from(r)
        .where(and(eq(r.docId, docId), eq(r.id, id)))
        .for("update")
    )[0];
  },
  async recent(db: Executor, docId: string, actor: string, shareId: string | null) {
    const after = new Date(Date.now() - 60_000);
    const [row] = await db
      .select({
        count: sql<number>`count(*)::int`,
        actorCount: sql<number>`count(*) filter(where ${r.actor}=${actor})::int`,
      })
      .from(r)
      .where(
        and(
          eq(r.docId, docId),
          gte(r.createdAt, after),
          shareId ? eq(r.shareId, shareId) : undefined,
        ),
      );
    return row!;
  },
  async list(
    db: Executor,
    docId: string,
    filter: {
      actor?: string | undefined;
      nodeId?: string | undefined;
      requestId?: string | undefined;
      offset?: number;
      limit?: number;
    } = {},
  ) {
    return db
      .select()
      .from(r)
      .where(
        and(
          eq(r.docId, docId),
          filter.actor ? eq(r.actor, filter.actor) : undefined,
          filter.requestId ? eq(r.id, filter.requestId) : undefined,
          filter.nodeId ? eq(r.nodeId, filter.nodeId) : undefined,
        ),
      )
      .orderBy(desc(r.updatedAt), desc(r.id))
      .limit(filter.limit ?? 100)
      .offset(filter.offset ?? 0);
  },
  async hasWaiting(db: Executor, docId: string) {
    const [pending] = await db
      .select({ id: r.id })
      .from(r)
      .where(and(eq(r.docId, docId), eq(r.status, "waiting")))
      .limit(1);
    return !!pending;
  },
  async pauseRules(db: Executor, docId: string) {
    await db
      .update(r)
      .set({ status: "cancelled", message: "文档已归档，规则暂停", updatedAt: new Date() })
      .where(and(eq(r.docId, docId), eq(r.status, "waiting"), eq(r.actor, "rules")));
  },
  async waiting(db: Executor, docId: string) {
    return db
      .select()
      .from(r)
      .where(and(eq(r.docId, docId), eq(r.status, "waiting")))
      .orderBy(r.createdAt)
      .for("update");
  },
  async set(
    db: Executor,
    id: string,
    status: Receipt["status"],
    message: string,
    prev: Receipt["status"],
    extra: { target?: string | null; runId?: string | null } = {},
  ) {
    return (
      await db
        .update(r)
        .set({ ...extra, status, message, updatedAt: new Date() })
        .where(and(eq(r.id, id), eq(r.status, prev)))
        .returning()
    )[0];
  },
  async channel(db: Executor, botId: string) {
    return (await db.select({ id: channels.id }).from(channels).where(eq(channels.botId, botId)))[0]
      ?.id;
  },
  async fromRequest(db: Executor, id: string) {
    const [row] = await db.select({ fireId: runs.fireId }).from(runs).where(eq(runs.id, id));
    return row?.fireId?.startsWith("doc-") ?? false;
  },
  async finish(db: Executor, id: string) {
    return (
      await db
        .update(r)
        .set({
          status: "unknown",
          message: "执行已结束，尚无业务回执，请核对结果",
          updatedAt: new Date(),
        })
        .where(and(or(eq(r.runId, id), eq(r.id, id)), eq(r.status, "running")))
        .returning({ docId: r.docId })
    )[0];
  },
  async removeBot(db: Executor, botId: string) {
    return db
      .update(r)
      .set({
        status: sql`case when ${r.status}='running' then 'unknown' else 'unassigned' end`,
        message: "执行者已移除，等待维护者核对",
        updatedAt: new Date(),
      })
      .where(and(eq(r.target, botId), inArray(r.status, ["running", "waiting"])))
      .returning({ docId: r.docId });
  },
  async revoke(db: Executor, shareId: string) {
    await db
      .update(r)
      .set({ status: "cancelled", message: "分享已撤销", updatedAt: new Date() })
      .where(and(eq(r.shareId, shareId), eq(r.status, "waiting")));
  },
  async linkScope(db: Executor, docId: string, id: string) {
    const [link] = await db
      .select({ scope: docShares.scope })
      .from(docShares)
      .where(
        and(
          eq(docShares.id, id),
          eq(docShares.docId, docId),
          isNull(docShares.revokedAt),
          isNull(docShares.seq),
          or(isNull(docShares.expiresAt), sql`${docShares.expiresAt} > now()`),
        ),
      )
      .for("share");
    return link?.scope;
  },
  async outstanding(
    db: Executor,
    input: Pick<RequestRecord, "docId" | "nodeId" | "rowId" | "actor" | "actionId" | "version">,
    once?: "document" | "actor",
  ) {
    const [row] = await db
      .select({ id: r.id })
      .from(r)
      .where(
        and(
          eq(r.docId, input.docId),
          eq(r.nodeId, input.nodeId),
          eq(r.actionId, input.actionId),
          once ? undefined : eq(r.version, input.version),
          input.rowId ? eq(r.rowId, input.rowId) : isNull(r.rowId),
          once === "document" ? undefined : eq(r.actor, input.actor),
          inArray(r.status, [
            "waiting",
            "running",
            "unknown",
            "unassigned",
            ...(once ? ["succeeded" as const] : []),
          ]),
        ),
      )
      .limit(1);
    return !!row;
  },
  async recover(db: Executor) {
    await db
      .update(r)
      .set({ status: "unknown", message: "服务已重启，待核对上次执行结果", updatedAt: new Date() })
      .where(eq(r.status, "running"));
    return db.selectDistinct({ id: r.docId }).from(r).where(eq(r.status, "waiting"));
  },
  async rule(db: Executor, docId: string, name: string) {
    return (
      await db
        .select()
        .from(s)
        .where(and(eq(s.docId, docId), eq(s.name, name)))
    )[0];
  },
  async match(db: Executor, docId: string, name: string, matched: boolean, lastAt: Date | null) {
    await db
      .insert(s)
      .values({ docId, name, matched, lastAt })
      .onConflictDoUpdate({ target: [s.docId, s.name], set: { matched, lastAt } });
  },
};
