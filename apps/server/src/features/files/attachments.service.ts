/**
 * 附件（D7）：存下成员上传的文件；发消息时校验附件并把它们挂到消息上；取消息时带出附件；
 * 任务下发和插话时的附件清单，以及每次任务能下载哪些附件。
 * 上传和 runner 下载附件的接口在 `uploads.routes.ts`，文件内容的存取在 `files.service.ts`；
 * 存消息、下发任务的是对话（`features/chats/`），它们经这里的方法用附件。
 *
 * - 类型不信浏览器声明的，由 `files.service.ts` 存的时候按内容和文件名判断；HTML 和 SVG 这类能带脚本的内容不会按页面直接返回。
 * - 附件只能用一次、只能用自己上传的、不能是成果的文件。`message_attachments.file_id` 有唯一约束，
 *   两条消息同时用同一个文件时后到的那条插入失败，`files.repository.ts` 把它换成 409。
 * - 上传了却一直没发出去的文件不被任何表引用，由 `files.service.ts` 的 `startSweeping` 清掉，这里不另起定时器。
 * - 一次任务能下载哪些附件记在内存里（`grant`），任务结束时由 hub 的 `onJobEnd` 删掉。
 *   不按数据库推算：库里查不出「这次任务是哪条消息触发的、中途插进来哪几条」。server 重启后执行中的任务都作废，记录丢了也没关系。
 */
import { FILE_MAX_BYTES, type JobAttachment } from "@minibot/protocol";
import type { FileRef } from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub } from "#core/hub/hub.ts";
import { fileRef } from "./files.presenter.ts";
import {
  attachedFileIds,
  attachedFiles,
  deliveredFileIds,
  filesByIds,
  insertAttachments,
} from "./files.repository.ts";
import { FileTooLargeError, type FilesService, type OpenedFile } from "./files.service.ts";

/** `upload` 的参数。 */
export type UploadInput = {
  /** 已经用 `file-name.ts` 的 `cleanFileName` 清洗过的文件名。 */
  name: string;
  /** 请求声明的字节数（`Content-Length`），没有声明时是 `NaN`。 */
  size: number;
  /** 文件内容。 */
  body: ReadableStream<Uint8Array>;
  /** 上传的成员。 */
  memberId: string;
};

/** 附件这一层，见 `createAttachmentsService`。 */
export type AttachmentsService = ReturnType<typeof createAttachmentsService>;

/**
 * 创建附件这一层。一个 server 进程只建一个（`app.ts`）。建的时候往 `hub` 上登记回调：任务结束时忘掉它能下载的附件。
 * @param deps `files` 是文件存储；`hub` 用来知道任务什么时候结束
 */
export function createAttachmentsService(deps: { db: Db; hub: Hub; files: FilesService }) {
  const { db, hub, files } = deps;
  // 任务 id → 这次任务能下载的附件 id。
  const grants = new Map<string, Set<string>>();
  hub.listen({ onJobEnd: (job) => grants.delete(job.id) });

  // 一批消息各自的附件，按附上的顺序。没有附件的消息不在里面。
  async function of(
    messageIds: readonly string[],
    executor: Executor = db,
  ): Promise<Map<string, FileRef[]>> {
    const found = new Map<string, FileRef[]>();
    if (messageIds.length === 0) return found;
    for (const { messageId, file } of await attachedFiles(executor, messageIds)) {
      const list = found.get(messageId) ?? [];
      list.push(fileRef(file));
      found.set(messageId, list);
    }
    return found;
  }

  return {
    /**
     * 存下一个成员上传的附件。类型由 `files.service.ts` 按内容和文件名定，不信浏览器声明的。
     * @returns 存好的文件
     * @throws 声明的或实际的大小超过 `FILE_MAX_BYTES` 时抛 `FileTooLargeError`（413，什么都不留下）；
     *   读请求体、写磁盘、数据库出错时原样抛出
     */
    async upload(input: UploadInput): Promise<FileRef> {
      if (Number.isFinite(input.size) && input.size > FILE_MAX_BYTES)
        throw new FileTooLargeError(FILE_MAX_BYTES);
      const row = await files.save({
        name: input.name,
        body: input.body,
        max: FILE_MAX_BYTES,
        uploadedBy: input.memberId,
      });
      return fileRef(row);
    },

    /**
     * 发消息前检查这些附件能不能用：文件存在、是这个成员上传的、不是成果、还没用在别的消息里。
     * 写法（是字符串列表、个数、不重复）已经由请求体的 schema 校验过。
     * @throws 不存在、不是他上传的、是成果时 `AppError("invalid", "附件不存在或已过期，请重新上传")`；
     *   已经用在别的消息里时 `AppError("conflict", …)`，原因里带文件名
     */
    async check(ids: readonly string[], memberId: string): Promise<void> {
      if (ids.length === 0) return;
      const rows = await filesByIds(db, ids);
      const used = await attachedFileIds(db, ids);
      const delivered = await deliveredFileIds(db, ids);
      for (const id of ids) {
        const row = rows.find((candidate) => candidate.id === id);
        // 别人上传的和不存在的一样说：附件 id 只有上传的人自己知道。
        if (!row || row.uploadedBy !== memberId || delivered.includes(id))
          throw new AppError("invalid", "附件不存在或已过期，请重新上传");
        if (used.includes(id))
          throw new AppError("conflict", `附件「${row.name}」已经发过了，请重新上传`);
      }
    },

    /**
     * 把附件挂到一条消息上，按给的顺序。写在调用方开的事务 `tx` 里，和存这条消息一起提交或回滚。
     * @throws 文件已经被别的消息用了时 `AppError("conflict", …)`，文件刚好被清掉了时 `AppError("invalid", …)`；调用方的事务随之回滚
     */
    async attach(tx: Executor, messageId: string, fileIds: readonly string[]): Promise<void> {
      await insertAttachments(tx, messageId, fileIds);
    },

    /**
     * 一批消息各自的附件，按附上的顺序（取消息、Bot 被唤醒时的背景用）。
     * @returns 没有附件的消息不在里面
     */
    of,

    /**
     * 触发这次任务的那条消息里的附件，放进 `job.attachments`，按附上的顺序。
     * @param messageId 触发任务的那条消息
     */
    async forJob(messageId: string): Promise<JobAttachment[]> {
      const list = (await of([messageId])).get(messageId) ?? [];
      return list.map(({ id, name, size, mime }) => ({ id, messageId, name, size, mime }));
    },

    /**
     * 记下一次任务可以下载这些附件：开始任务时是 `job.attachments`，插话时是插话带来的。在把 `job` 或 `steer` 发给 runner 之前调用，
     * 不然 runner 来下载时可能还没记上。任务结束时自动忘掉。
     */
    grant(jobId: string, list: readonly JobAttachment[]): void {
      if (list.length === 0) return;
      const ids = grants.get(jobId) ?? new Set<string>();
      for (const { id } of list) ids.add(id);
      grants.set(jobId, ids);
    },

    /**
     * runner 下载一个附件：只认这次任务记下的（`grant`）。
     * @throws 不在这次任务的附件里、或者文件已经不在了时抛 `AppError("not-found", …)`，不区分是哪一种
     */
    async download(jobId: string, fileId: string): Promise<OpenedFile> {
      const found = grants.get(jobId)?.has(fileId) ? await files.open(fileId) : undefined;
      if (!found) throw new AppError("not-found", "没有这个附件，或者它不在这次任务的附件里");
      return found;
    },
  };
}
