/**
 * 连接（MCP，D5）的数据库查询：`connections`、`connection_secrets` 两张表，
 * 以及凭证卡片所在的 `messages`（卡片是消息里的 `secret` 段，按 jsonb 包含查出来改）。本功能的 service 和 pool 用。
 * 名称按字节排序（`byBytes`），不随数据库的区域设置变；同一归属下重名（`23505`）在这里换成 `AppError`。
 */
import { randomUUID } from "node:crypto";
import { RESULT_TTL, RESULT_COUNT, RESULT_QUOTA } from "@minibot/protocol";
import type { McpTransportArgs } from "@minibot/protocol";
import type { Part } from "@minibot/protocol/api";
import { and, asc, desc, eq, inArray, isNull, or, sql, lt, gt } from "drizzle-orm";
import { byBytes, type Db, type Executor, pgConstraint, pgErrorCode } from "#core/db/client.ts";
import {
  bots,
  connectionSecrets,
  connections,
  mcpResults,
  messages,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** `connections` 表的一行。 */
export type ConnectionRow = typeof connections.$inferSelect;

/** 一条凭证填没填、谁在什么时候填的（不带值）。 */
export type SecretState = Pick<
  typeof connectionSecrets.$inferSelect,
  "connectionId" | "name" | "filledBy" | "filledAt"
>;

/** 一条消息在哪、是谁的：凭证卡片所在的消息。 */
export type CardMessage = {
  id: string;
  chatId: string;
  runId: string | null;
  authorId: string;
  createdAt: Date;
};

/** 含凭证卡片的一条消息：在哪、是谁的，和它的全部段落。 */
export type CardMessageWithParts = CardMessage & { parts: Part[] };

// Drizzle 的错误可能附带含凭证的查询参数。
function rejected(error: unknown, name: string, ownerBotId: string | null): never {
  if (pgErrorCode(error) === "23505")
    throw new AppError(
      "conflict",
      `已经有一条${ownerBotId === null ? "团队共享的" : "你自己的"}连接叫 ${name}，要改它用 update`,
    );
  throw new Error("保存 MCP 连接设置失败");
}

// 设置写进哪几列。
const transportColumns = (t: McpTransportArgs) => ({ url: t.url, headers: t.headers ?? {} });

// 这个 Bot 能用的连接：团队共享的加它自己的。
const usableBy = (botId: string) =>
  or(isNull(connections.ownerBotId), eq(connections.ownerBotId, botId));

/** 一条连接；没有时是 `undefined`。 */
export async function findConnection(db: Executor, id: string): Promise<ConnectionRow | undefined> {
  const [row] = await db.select().from(connections).where(eq(connections.id, id));
  return row;
}

/** 全部连接的 id。 */
export async function listConnectionIds(db: Executor): Promise<string[]> {
  const rows = await db.select({ id: connections.id }).from(connections);
  return rows.map((row) => row.id);
}

/** 全部启用的连接的 id。 */
export async function listEnabledIds(db: Executor): Promise<string[]> {
  const rows = await db
    .select({ id: connections.id })
    .from(connections)
    .where(eq(connections.enabled, true));
  return rows.map((row) => row.id);
}

/** 这个 Bot 能用的、叫这个名字的连接：团队共享的和它自己的，最多两条，先后不定。 */
export async function findUsableConnections(
  db: Executor,
  botId: string,
  name: string,
): Promise<ConnectionRow[]> {
  return db
    .select()
    .from(connections)
    .where(and(eq(connections.name, name), usableBy(botId)));
}

/**
 * 这个 Bot 能用的全部连接（同名的两条都在），按名称排。
 * @param enabledOnly 只要启用的
 */
export async function listUsableConnections(
  db: Executor,
  botId: string,
  enabledOnly = false,
): Promise<ConnectionRow[]> {
  return db
    .select()
    .from(connections)
    .where(enabledOnly ? and(eq(connections.enabled, true), usableBy(botId)) : usableBy(botId))
    .orderBy(byBytes(connections.name));
}

/** 全部连接，给网页：先团队共享的，再按 Bot 新建的先后，同一归属内按名称排。 */
export async function listAllConnections(db: Executor): Promise<ConnectionRow[]> {
  const rows = await db
    .select({ row: connections })
    .from(connections)
    .leftJoin(bots, eq(bots.id, connections.ownerBotId))
    .orderBy(
      sql`${connections.ownerBotId} is not null`,
      asc(bots.createdAt),
      asc(connections.ownerBotId),
      byBytes(connections.name),
    );
  return rows.map((row) => row.row);
}

/**
 * 填过的凭证（不带值）。
 * @param connectionIds 只要这几条连接的；不给时是全部连接的
 */
export async function listSecretStates(
  db: Executor,
  connectionIds?: string[],
): Promise<SecretState[]> {
  return db
    .select({
      connectionId: connectionSecrets.connectionId,
      name: connectionSecrets.name,
      filledBy: connectionSecrets.filledBy,
      filledAt: connectionSecrets.filledAt,
    })
    .from(connectionSecrets)
    .where(connectionIds ? inArray(connectionSecrets.connectionId, connectionIds) : undefined);
}

/** 一条连接填过的凭证：名称 → 值。 */
export async function secretValues(
  db: Executor,
  connectionId: string,
): Promise<Map<string, string>> {
  const rows = await db
    .select({ name: connectionSecrets.name, value: connectionSecrets.value })
    .from(connectionSecrets)
    .where(eq(connectionSecrets.connectionId, connectionId));
  return new Map(rows.map((row) => [row.name, row.value]));
}

/** 记下一条连接最近一次连上时提供的工具（名称和说明）。 */
export async function saveTools(
  db: Executor,
  id: string,
  tools: ConnectionRow["tools"],
): Promise<void> {
  await db.update(connections).set({ tools }).where(eq(connections.id, id));
}

/**
 * 新建一条连接。
 * @param values `ownerBotId` 为空是团队共享的；`updatedBy` 是建它的 Bot
 * @returns 插好的整行
 * @throws 同一归属下已经有这个名字时抛 `AppError("conflict", …)`
 */
export async function insertConnection(
  db: Executor,
  values: {
    ownerBotId: string | null;
    name: string;
    transport: McpTransportArgs;
    updatedBy: string;
  },
): Promise<ConnectionRow> {
  const [row] = await db
    .insert(connections)
    .values({
      ownerBotId: values.ownerBotId,
      name: values.name,
      ...transportColumns(values.transport),
      updatedBy: values.updatedBy,
    })
    .returning()
    .catch((error: unknown) => rejected(error, values.name, values.ownerBotId));
  // `insert … returning` 插一行就返回一行。
  return row!;
}

/**
 * 改一条连接的名称和设置（不给 `transport` 时设置不变），记下改它的 Bot 和时间。
 * @returns 改完的整行；没有这一条，或准备改设置时有别的调用已改过它的设置，则返回 `undefined`
 * @throws 改成的名称在同一归属下已经有了时抛 `AppError("conflict", …)`
 */
export async function updateConnection(
  db: Executor,
  row: Pick<ConnectionRow, "id" | "ownerBotId" | "url" | "headers">,
  change: { name: string; transport?: McpTransportArgs | undefined; updatedBy: string },
): Promise<ConnectionRow | undefined> {
  const [updated] = await db
    .update(connections)
    .set({
      name: change.name,
      ...(change.transport && transportColumns(change.transport)),
      updatedBy: change.updatedBy,
      updatedAt: new Date(),
      accessVersion: randomUUID(),
    })
    .where(
      and(
        eq(connections.id, row.id),
        change.transport
          ? and(eq(connections.url, row.url), eq(connections.headers, row.headers))
          : undefined,
      ),
    )
    .returning()
    .catch((error: unknown) => rejected(error, change.name, row.ownerBotId));
  return updated;
}

/**
 * 启用或停用一条连接，记下改它的 Bot 和时间。
 * @returns 改完的整行；没有这一条时是 `undefined`
 */
export async function setConnectionEnabled(
  db: Executor,
  id: string,
  change: { enabled: boolean; updatedBy: string },
): Promise<ConnectionRow | undefined> {
  const [updated] = await db
    .update(connections)
    .set({
      enabled: change.enabled,
      updatedBy: change.updatedBy,
      updatedAt: new Date(),
      accessVersion: randomUUID(),
    })
    .where(eq(connections.id, id))
    .returning();
  return updated;
}

/** 删一条连接，它的凭证由外键级联删除。 */
export async function deleteConnection(db: Executor, id: string): Promise<void> {
  await db.delete(connections).where(eq(connections.id, id));
}

/** 存一条凭证：已经填过的换成新的值、填的人和时间。连接并发删除时抛 `not-found`。 */
export async function upsertSecret(
  db: Executor,
  secret: { connectionId: string; name: string; value: string; filledBy: string; filledAt: Date },
): Promise<void> {
  await db
    .update(connections)
    .set({ accessVersion: randomUUID() })
    .where(eq(connections.id, secret.connectionId));
  await db
    .insert(connectionSecrets)
    .values(secret)
    .onConflictDoUpdate({
      target: [connectionSecrets.connectionId, connectionSecrets.name],
      set: { value: secret.value, filledBy: secret.filledBy, filledAt: secret.filledAt },
    })
    .catch((error: unknown) => {
      if (pgConstraint(error) === "connection_secrets_connection_id_connections_id_fk")
        throw new AppError("not-found", "没有这条连接，可能已经被删了");
      throw new Error("保存 MCP 凭证失败");
    });
}

/** 这几次任务的回复所在的消息，新的在前。 */
export async function listRunMessages(db: Executor, runIds: string[]): Promise<CardMessage[]> {
  return db
    .select({
      id: messages.id,
      chatId: messages.channelId,
      runId: messages.runId,
      authorId: messages.authorId,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(inArray(messages.runId, runIds))
    .orderBy(desc(messages.createdAt));
}

// 选出消息里「在哪、是谁的」和全部段落。
const cardColumns = {
  id: messages.id,
  chatId: messages.channelId,
  runId: messages.runId,
  authorId: messages.authorId,
  createdAt: messages.createdAt,
  parts: messages.parts,
};

// 段落里有一段包含 `part` 的全部字段的消息（jsonb 包含）。
const hasPart = (part: Record<string, string>) =>
  sql`${messages.parts} @> ${JSON.stringify([part])}::jsonb`;

/** 含这条连接的凭证卡片（不管状态）的全部消息，旧的在前。 */
export async function listCardMessages(
  db: Executor,
  connectionId: string,
): Promise<CardMessageWithParts[]> {
  return db
    .select(cardColumns)
    .from(messages)
    .where(hasPart({ kind: "secret", connectionId }))
    .orderBy(asc(messages.createdAt));
}

/** 含还在等的凭证卡片的消息，新的在前，最多 `limit` 条。 */
export async function listWaitingCardMessages(
  db: Executor,
  limit: number,
): Promise<CardMessageWithParts[]> {
  return db
    .select(cardColumns)
    .from(messages)
    .where(hasPart({ kind: "secret", state: "waiting" }))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
}

/**
 * 最近一张这条凭证的卡片（不管状态）所在的消息。
 * @returns 没有时是 `undefined`
 */
export async function findLatestCardMessage(
  db: Executor,
  connectionId: string,
  name: string,
): Promise<CardMessage | undefined> {
  const [row] = await db
    .select(cardColumns)
    .from(messages)
    .where(hasPart({ kind: "secret", connectionId, name }))
    .orderBy(desc(messages.createdAt))
    .limit(1);
  return row;
}

/** 换掉一条消息的全部段落。 */
export async function setMessageParts(db: Executor, id: string, parts: Part[]): Promise<void> {
  await db.update(messages).set({ parts }).where(eq(messages.id, id));
}

/** 锁住 Bot 后按会话清理最旧的记录，避免并发写入绕过配额。只接收已经抹掉凭证的文字。 */
export async function saveMcpResult(db: Db, item: typeof mcpResults.$inferInsert): Promise<string> {
  return db.transaction(async (tx) => {
    await tx.select({ id: bots.id }).from(bots).where(eq(bots.id, item.botId)).for("update");
    await tx.delete(mcpResults).where(lt(mcpResults.createdAt, new Date(Date.now() - RESULT_TTL)));
    const [result] = await tx.insert(mcpResults).values(item).returning({ id: mcpResults.id });
    const rows = await tx
      .select({ id: mcpResults.id, size: sql<number>`octet_length(${mcpResults.content})` })
      .from(mcpResults)
      .where(and(eq(mcpResults.botId, item.botId), eq(mcpResults.sessionId, item.sessionId)))
      .orderBy(
        desc(sql`${mcpResults.id} = ${result!.id}`),
        desc(mcpResults.createdAt),
        desc(mcpResults.id),
      );
    let used = 0;
    const discard = rows.filter(
      ({ size }, i) => (used += size) > RESULT_QUOTA || i >= RESULT_COUNT,
    );
    if (discard.length)
      await tx.delete(mcpResults).where(
        inArray(
          mcpResults.id,
          discard.map((r) => r.id),
        ),
      );
    return result!.id;
  });
}

/** 只读当前任务所属会话且连接仍启用、授权版本未变的结果。 */
export async function getMcpResult(db: Executor, id: string, botId: string, sessionId: string) {
  const [row] = await db
    .select({ result: mcpResults })
    .from(mcpResults)
    .innerJoin(
      connections,
      and(
        eq(mcpResults.connectionId, connections.id),
        eq(mcpResults.accessVersion, connections.accessVersion),
        eq(connections.enabled, true),
      ),
    )
    .where(
      and(
        eq(mcpResults.id, id),
        eq(mcpResults.botId, botId),
        eq(mcpResults.sessionId, sessionId),
        gt(mcpResults.createdAt, new Date(Date.now() - RESULT_TTL)),
      ),
    );
  return row?.result;
}
