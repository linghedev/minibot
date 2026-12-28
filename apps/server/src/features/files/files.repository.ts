/**
 * 文件和附件的数据库查询：`files` 表（存在 server 上的文件的元数据，D2、D7）和 `message_attachments` 表（消息的附件，D7）。
 * 本功能的 `files.service.ts`（文件存储）和 `attachments.service.ts`（附件）共用。
 * 把附件挂到消息上时数据库拒绝的错误码（文件已经被别的消息用了、文件刚好被清掉了）在这里换成 `AppError`。
 */
import { and, asc, eq, inArray, isNull, lt, notExists, or, sql } from "drizzle-orm";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import {
  deliverables,
  files,
  scheduledMessages,
  messageAttachments,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** `files` 表的一行。 */
export type FileRow = typeof files.$inferSelect;

/** 存一个文件时写的列；`created_at` 用表的默认值。 */
export type NewFile = Pick<
  typeof files.$inferInsert,
  "id" | "name" | "mime" | "size" | "uploadedBy"
>;

/**
 * 插一行文件的元数据。
 * @returns 插好的整行
 */
export async function insertFile(db: Executor, values: NewFile): Promise<FileRow> {
  const [row] = await db.insert(files).values(values).returning();
  // `insert … returning` 插一行就返回一行。
  return row!;
}

/** 一个文件的元数据；没有时是 `undefined`。 */
export async function findFile(db: Executor, id: string): Promise<FileRow | undefined> {
  const [row] = await db.select().from(files).where(eq(files.id, id));
  return row;
}

/**
 * 删一个文件的元数据，引用它的成果、附件随之级联删除。
 * @returns 原来有没有这一行
 */
export async function deleteFile(db: Executor, id: string): Promise<boolean> {
  const deleted = await db.delete(files).where(eq(files.id, id)).returning({ id: files.id });
  return deleted.length > 0;
}

/**
 * 没有被成果或附件引用、又建得足够早的文件：成员上传的要在 `uploadedBefore` 之前建的，不是成员上传的（成果）要在 `deliveredBefore` 之前建的。
 * @returns 这些文件的 id
 */
export async function orphanFileIds(
  db: Executor,
  limits: { uploadedBefore: Date; deliveredBefore: Date },
): Promise<string[]> {
  const rows = await db
    .select({ id: files.id })
    .from(files)
    .where(
      and(
        or(
          lt(files.createdAt, limits.uploadedBefore),
          and(isNull(files.uploadedBy), lt(files.createdAt, limits.deliveredBefore)),
        ),
        notExists(
          db
            .select()
            .from(scheduledMessages)
            .where(sql`${scheduledMessages.body}->'attachments' ? ${files.id}`),
        ),
        notExists(db.select().from(deliverables).where(eq(deliverables.fileId, files.id))),
        notExists(
          db.select().from(messageAttachments).where(eq(messageAttachments.fileId, files.id)),
        ),
      ),
    );
  return rows.map((row) => row.id);
}

/** 全部文件一共几个、占多少字节。 */
export async function fileUsage(db: Executor): Promise<{ count: number; bytes: number }> {
  const [row] = await db
    .select({
      count: sql<number>`count(*)::int`,
      bytes: sql<number>`coalesce(sum(${files.size}), 0)::bigint`,
    })
    .from(files);
  // `count` 和 `bytes` 经驱动可能是字符串（`bigint`），所以再转一次数字。
  return { count: Number(row?.count ?? 0), bytes: Number(row?.bytes ?? 0) };
}

/** 一批文件的 id、文件名、上传的成员（成果是 `null`）；不存在的不在里面。 */
export async function filesByIds(
  db: Executor,
  ids: readonly string[],
): Promise<{ id: string; name: string; uploadedBy: string | null }[]> {
  return db
    .select({ id: files.id, name: files.name, uploadedBy: files.uploadedBy })
    .from(files)
    .where(inArray(files.id, [...ids]));
}

/** 这批文件里已经挂在某条消息上的那些的 id。 */
export async function attachedFileIds(db: Executor, ids: readonly string[]): Promise<string[]> {
  const rows = await db
    .select({ fileId: messageAttachments.fileId })
    .from(messageAttachments)
    .where(inArray(messageAttachments.fileId, [...ids]));
  return rows.map((row) => row.fileId);
}

/** 这批文件里是成果的那些的 id。 */
export async function deliveredFileIds(db: Executor, ids: readonly string[]): Promise<string[]> {
  const rows = await db
    .select({ fileId: deliverables.fileId })
    .from(deliverables)
    .where(inArray(deliverables.fileId, [...ids]));
  return rows.map((row) => row.fileId);
}

// 挂附件被数据库拒绝时，换成给用户看的原因；别的错原样抛出。
// `file_id` 有唯一约束：两条消息同时用同一个文件时后到的那条失败；文件在校验之后被清掉了时外键失败。
function rejectedAttachments(error: unknown): never {
  const code = pgErrorCode(error);
  if (code === "23505") throw new AppError("conflict", "附件已经发过了，请重新上传");
  if (code === "23503") throw new AppError("invalid", "附件不存在或已过期，请重新上传");
  throw error;
}

/**
 * 把文件挂到一条消息上，`position` 按给的顺序从 0 起。要和存这条消息放在同一个事务里，失败时整条消息不存。
 * @throws 文件已经被别的消息用了时 `AppError("conflict", …)`；文件不存在了时 `AppError("invalid", …)`
 */
export async function insertAttachments(
  db: Executor,
  messageId: string,
  fileIds: readonly string[],
): Promise<void> {
  if (fileIds.length === 0) return;
  await db
    .insert(messageAttachments)
    .values(fileIds.map((fileId, position) => ({ messageId, fileId, position })))
    .catch(rejectedAttachments);
}

/** 一批消息的附件，每条消息里按附上的顺序；没有附件的消息不出现。 */
export async function attachedFiles(
  db: Executor,
  messageIds: readonly string[],
): Promise<{ messageId: string; file: FileRow }[]> {
  return db
    .select({ messageId: messageAttachments.messageId, file: files })
    .from(messageAttachments)
    .innerJoin(files, eq(files.id, messageAttachments.fileId))
    .where(inArray(messageAttachments.messageId, [...new Set(messageIds)]))
    .orderBy(asc(messageAttachments.position));
}
