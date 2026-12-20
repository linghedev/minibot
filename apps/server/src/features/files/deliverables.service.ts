/**
 * 成果（D2）这一层：列出、删除，以及 runner 交付文件。文件的存取在 `files.service.ts`，接口在 `deliverables.routes.ts`。
 *
 * 交付的顺序：（接口认出任务）→ 看这次任务交付了几个（超了 429）→ 校验请求头 → 存文件（边收边数字节，超限 413）→ 再确认任务还在执行
 * → 登记成果 → 往这次任务的回复末尾加一段 `deliverable`（`hub.appendPart`，对话那边经 hub 的回调推给网页并存库）。
 * 存完文件之后任务结束了的，把文件删掉并回 401，不留下没人引用的成果。
 * 请求头的值来自 runner，不可信，在这里而不是接口里校验，为的是先报 429 再报请求头不对，和原来的先后一样：
 * 文件名和说明解码失败、长度不对时 400；文件名里的斜杠和控制字符换成 `_`（它只用于显示和下载）。
 *
 * 删除一份成果：先把对话里那张卡片改成「已删除」（任务还在执行时改内存里的回复，否则改库里的），再删文件（成果的行随之级联删掉）。
 */
import { randomUUID } from "node:crypto";
import { type DeliverResponse, FILE_MAX_BYTES } from "@minibot/protocol";
import type { Deliverable, DeliverablesQuery, Part } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Hub, RunningJob } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { presentDeliverable } from "./deliverables.presenter.ts";
import {
  botExists,
  type DeliverableRow,
  findDeliverable,
  findDeliverableCursor,
  findMessageParts,
  findReplyOfRun,
  insertDeliverable,
  listDeliverables,
  updateMessageParts,
} from "./deliverables.repository.ts";
import { fileRef } from "./files.presenter.ts";
import type { FileRow } from "./files.repository.ts";
import { FileTooLargeError, type FilesService } from "./files.service.ts";

const NAME_MAX = 255;
const NOTE_MAX = 500;
const TOOL_CALL_ID_MAX = 200;
/** 一次任务最多交付几个文件。 */
const DELIVERABLES_PER_JOB_MAX = 50;
// 文件名里要换成 `_` 的：斜杠、反斜杠和控制字符。
// oxlint-disable-next-line no-control-regex -- 要换掉的正是控制字符
const UNSAFE_NAME_CHARS = /[/\\\u0000-\u001f\u007f]/g;

const tooLarge = () =>
  new AppError(
    "too-large",
    `文件超过 ${FILE_MAX_BYTES / 1024 / 1024} MB 的上限，没有交付。可以先压缩，或者拆成几个文件分别交付`,
  );

const jobEnded = () => new AppError("unauthenticated", "任务令牌无效或任务已结束");

/**
 * 解码一个用 `encodeURIComponent` 编码过的请求头。
 * @throws 解码失败时抛 `AppError("invalid", …)`，原因是给模型看的
 */
function decodeHeader(raw: string, label: string): string {
  try {
    return decodeURIComponent(raw);
  } catch {
    // 不是合法的百分号编码：按请求不对处理。
    throw new AppError("invalid", `${label}没有按 encodeURIComponent 编码`);
  }
}

/**
 * 交付的文件名：解码、去掉首尾空白，斜杠和控制字符换成 `_`。
 * @throws 没有、解码失败、超过 255 个字符时抛 `AppError("invalid", …)`
 */
function deliveredName(raw: string | undefined): string {
  const name = decodeHeader(raw ?? "", "文件名")
    .trim()
    .replace(UNSAFE_NAME_CHARS, "_");
  if (!name) throw new AppError("invalid", "缺少文件名（X-File-Name）");
  if (name.length > NAME_MAX) throw new AppError("invalid", `文件名不能超过 ${NAME_MAX} 个字符`);
  return name;
}

/** `deliver` 的参数：runner 发来的请求头原样（没有的是 `undefined`）和请求体。 */
export type DeliverInput = {
  /** `X-File-Name`：`encodeURIComponent` 编码过的文件名。 */
  fileName: string | undefined;
  /** `X-Tool-Call-Id`：交付它的那次 `deliver` 工具调用的 id。 */
  toolCallId: string | undefined;
  /** `X-Note`：`encodeURIComponent` 编码过的一句说明，可以没有。 */
  note: string | undefined;
  /** 声明的字节数（`Content-Length`），没有声明时是 `NaN`。 */
  size: number;
  /** 文件内容。 */
  body: ReadableStream<Uint8Array> | Uint8Array;
};

/** 成果这一层，见 `createDeliverablesService`。 */
export type DeliverablesService = ReturnType<typeof createDeliverablesService>;

/**
 * 创建成果这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `hub` 用来看任务还在不在、往回复里加成果卡片；`events` 发 `changed: deliverables` 和卡片变成「已删除」的 `part`；
 *   `files` 存取文件内容
 */
export function createDeliverablesService(deps: {
  db: Db;
  hub: Hub;
  events: Events;
  files: FilesService;
}) {
  const { db, hub, events, files } = deps;

  // 把对话里那张卡片改成「已删除」。任务还在执行时回复以内存里的为准（任务结束时整份写库），所以两处都改。
  async function markRemoved(row: DeliverableRow, messageId: string) {
    const removed = (part: Part): Part =>
      part.kind === "deliverable" && part.deliverableId === row.id
        ? { ...part, removed: true }
        : part;
    const job = row.runId !== null ? hub.job(row.runId) : undefined;
    const message = await findMessageParts(db, messageId);
    if (!message) return;
    const parts = job ? job.parts : message.parts;
    const index = parts.findIndex((p) => p.kind === "deliverable" && p.deliverableId === row.id);
    if (index < 0) return;
    const part = removed(parts[index]!);
    // 内存里的回复：换掉这一段（不改原来那个对象，见 `hub.job` 的说明）。
    if (job) job.parts[index] = part;
    await updateMessageParts(db, message.id, message.parts.map(removed));
    events.publish({ type: "part", chatId: message.chatId, messageId: message.id, index, part });
  }

  return {
    /**
     * 全团队的成果，最新的在前（同一时刻的按 id 倒序，和分页的游标一致）。
     * @throws `before` 不是现有成果的 id 时抛 `AppError("invalid", "before 不是现有的成果")`
     */
    async list(query: DeliverablesQuery): Promise<Deliverable[]> {
      let before: { id: string; createdAt: Date } | undefined;
      if (query.before !== undefined) {
        before = await findDeliverableCursor(db, query.before);
        if (!before) throw new AppError("invalid", "before 不是现有的成果");
      }
      const rows = await listDeliverables(db, { before, limit: query.limit });
      return rows.map(({ deliverable, file }) => presentDeliverable(deliverable, file));
    },

    /**
     * 一个 Bot 的全部成果，最新的在前。
     * @throws 没有这个 Bot 时抛 `AppError("not-found", "没有这个 Bot")`
     */
    async listForBot(botId: string): Promise<Deliverable[]> {
      if (!(await botExists(db, botId))) throw new AppError("not-found", "没有这个 Bot");
      const rows = await listDeliverables(db, { botId });
      return rows.map(({ deliverable, file }) => presentDeliverable(deliverable, file));
    },

    /**
     * 删除一份成果：对话里的卡片改成「已删除」（发 `part` 事件），删掉文件，发 `changed: deliverables`。
     * @throws 没有这份成果时抛 `AppError("not-found", "没有这份成果")`
     */
    async remove(id: string): Promise<void> {
      const row = await findDeliverable(db, id);
      if (!row) throw new AppError("not-found", "没有这份成果");
      if (row.messageId !== null) await markRemoved(row, row.messageId);
      await files.remove(row.fileId);
      events.publish({ type: "changed", resource: "deliverables" });
    },

    /**
     * runner 交付一个文件（`deliver` 工具），顺序见本文件开头。成功后发 `changed: deliverables`。
     * @param job 接口按任务令牌认出的任务
     * @throws 这次任务已经交付了 50 个时 `AppError("too-many", …)`；请求头不对时 `AppError("invalid", …)`；
     *   超过大小上限时 `AppError("too-large", …)`；存文件期间任务结束了时 `AppError("unauthenticated", …)`。原因都是给模型看的
     */
    async deliver(job: RunningJob, input: DeliverInput): Promise<DeliverResponse> {
      // 一台出了问题的机器可以拿着自己的任务令牌不停地交付：按任务限个数，免得把 server 的磁盘写满。
      const delivered = hub.job(job.id)?.parts.filter((part) => part.kind === "deliverable").length;
      if ((delivered ?? 0) >= DELIVERABLES_PER_JOB_MAX)
        throw new AppError(
          "too-many",
          `这次任务已经交付了 ${DELIVERABLES_PER_JOB_MAX} 个文件，不能再交付。把剩下的打包成一个文件，或者留到下一次任务`,
        );
      const name = deliveredName(input.fileName);
      const toolCallId = input.toolCallId?.trim() ?? "";
      if (!toolCallId) throw new AppError("invalid", "缺少这次工具调用的 id（X-Tool-Call-Id）");
      if (toolCallId.length > TOOL_CALL_ID_MAX)
        throw new AppError(
          "invalid",
          `这次工具调用的 id（X-Tool-Call-Id）不能超过 ${TOOL_CALL_ID_MAX} 个字符`,
        );
      const note = input.note === undefined ? "" : decodeHeader(input.note, "说明").trim();
      if (note.length > NOTE_MAX) throw new AppError("invalid", `说明不能超过 ${NOTE_MAX} 个字符`);
      if (input.size > FILE_MAX_BYTES) throw tooLarge();

      let file: FileRow;
      try {
        file = await files.save({ name, body: input.body, max: FILE_MAX_BYTES });
      } catch (error) {
        if (error instanceof FileTooLargeError) throw tooLarge();
        throw error;
      }
      const message = await findReplyOfRun(db, job.id);
      const id = randomUUID();
      const ref = fileRef(file);
      const part: Part = {
        kind: "deliverable",
        deliverableId: id,
        toolCallId,
        file: ref,
        ...(note && { note }),
      };
      // 上传要一点时间，这期间任务可能已经结束（被停止、Bot 被删）：那就不登记，文件也不留。
      if (!hub.job(job.id)) {
        await files.remove(file.id);
        throw jobEnded();
      }
      try {
        await insertDeliverable(db, {
          id,
          fileId: file.id,
          botId: job.botId,
          channelId: message?.chatId,
          messageId: message?.id,
          runId: job.id,
          note: note || null,
        });
      } catch (error) {
        await files.remove(file.id);
        throw error;
      }
      if (hub.appendPart(job.id, part) === undefined) {
        await files.remove(file.id);
        throw jobEnded();
      }
      events.publish({ type: "changed", resource: "deliverables" });
      return {
        id,
        name,
        size: file.size,
        fileId: file.id,
        ...(ref.preview && { preview: ref.preview }),
      };
    },
  };
}
