/**
 * 成果（D2）的数据库查询：`deliverables` 表、交付者的名称和所在的回复（`messages` 表）。
 * 只给本功能的 `deliverables.service.ts` 用。
 */
import type { DeliverablesQuery, Part } from "@minibot/protocol/api";
import { and, desc, eq, inArray, lt, notInArray, or, sql, type SQLWrapper } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { bots, deliverables, files, messages } from "#core/db/schema/index.ts";
import type { FileRow } from "./files.repository.ts";
import { IMAGE_MIMES } from "./mime.ts";

/** `deliverables` 表的一行。 */
export type DeliverableRow = typeof deliverables.$inferSelect;

/** 登记一份成果时写的列；`created_at` 用表的默认值。 */
export type NewDeliverable = Omit<typeof deliverables.$inferInsert, "createdAt">;

/** 一份成果和它的文件。 */
export type DeliverableWithFile = { deliverable: DeliverableRow; file: FileRow };

/** 一份成果；没有时是 `undefined`。 */
export async function findDeliverable(
  db: Executor,
  id: string,
): Promise<DeliverableRow | undefined> {
  const [row] = await db.select().from(deliverables).where(eq(deliverables.id, id));
  return row;
}

/** 一份成果的创建时间（分页的游标用）；没有这份成果时是 `undefined`。 */
export async function findDeliverableCursor(
  db: Executor,
  id: string,
): Promise<{ id: string; createdAt: Date } | undefined> {
  const [row] = await db
    .select({ id: deliverables.id, createdAt: deliverables.createdAt })
    .from(deliverables)
    .where(eq(deliverables.id, id));
  return row;
}

/**
 * 取成果和它们的文件，最新的在前（同一时刻的按 id 倒序，和分页的游标一致）。
 * @param filter 指定交付者 id 时只搜索文件名和说明。团队搜索也匹配 Bot 现名和交付时的署名，原 Bot 被删后仍能搜到。
 */
export async function listDeliverables(
  db: Executor,
  filter: Omit<DeliverablesQuery, "before"> & {
    botId?: string | undefined;
    before?: { id: string; createdAt: Date } | undefined;
  },
): Promise<DeliverableWithFile[]> {
  const { botId, before, limit, kind, q } = filter;
  const matches = (column: SQLWrapper) => sql`strpos(lower(${column}), lower(${q})) > 0`;
  const select = db
    .select({ deliverable: deliverables, file: files })
    .from(deliverables)
    .innerJoin(files, eq(files.id, deliverables.fileId))
    .leftJoin(bots, eq(bots.id, deliverables.botId))
    .where(
      and(
        botId === undefined ? undefined : eq(deliverables.botId, botId),
        q
          ? or(
              matches(files.name),
              matches(deliverables.note),
              botId === undefined ? matches(deliverables.botName) : undefined,
              botId === undefined ? matches(bots.name) : undefined,
            )
          : undefined,
        kind === "image" ? inArray(files.mime, IMAGE_MIMES) : undefined,
        kind === "file" ? notInArray(files.mime, IMAGE_MIMES) : undefined,
        before &&
          or(
            lt(deliverables.createdAt, before.createdAt),
            and(eq(deliverables.createdAt, before.createdAt), lt(deliverables.id, before.id)),
          ),
      ),
    )
    .orderBy(desc(deliverables.createdAt), desc(deliverables.id));
  return limit === undefined ? select : select.limit(limit);
}

/** 登记一份成果。 */
export async function insertDeliverable(db: Executor, values: NewDeliverable): Promise<void> {
  await db.insert(deliverables).values(values);
}

/** 有没有这个 Bot。 */
export async function botExists(db: Executor, id: string): Promise<boolean> {
  const [row] = await db.select({ id: bots.id }).from(bots).where(eq(bots.id, id));
  return row !== undefined;
}

/** 按任务查交付者的名称和回复位置。Bot 被删时返回 `undefined`，只有回复被删时仍能署名。 */
export async function findDeliverySource(
  db: Executor,
  botId: string,
  runId: string,
): Promise<{ botName: string; messageId: string | null; chatId: string | null } | undefined> {
  const [row] = await db
    .select({ botName: bots.name, messageId: messages.id, chatId: messages.channelId })
    .from(bots)
    .leftJoin(messages, and(eq(messages.authorId, bots.id), eq(messages.runId, runId)))
    .where(eq(bots.id, botId));
  return row;
}

/** 一条消息在哪个对话里、存着的段落；没有这条消息时是 `undefined`。 */
export async function findMessageParts(
  db: Executor,
  id: string,
): Promise<{ id: string; chatId: string; parts: Part[] } | undefined> {
  const [row] = await db
    .select({ id: messages.id, chatId: messages.channelId, parts: messages.parts })
    .from(messages)
    .where(eq(messages.id, id));
  return row;
}

/** 换掉一条消息存着的段落。 */
export async function updateMessageParts(db: Executor, id: string, parts: Part[]): Promise<void> {
  await db.update(messages).set({ parts }).where(eq(messages.id, id));
}
