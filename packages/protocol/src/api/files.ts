/**
 * server 上存着的文件：D2 的成果、D7 的附件共用的文件信息，成果，以及全部文件占了多大。
 * 文件的下载、预览和上传不是 JSON 接口，路径见 `endpoints.ts` 的 `RawApi`。成果列表的查询参数写成 zod schema，server 用它校验。
 */
import { z } from "zod";
import type { FilePreview } from "#common/files.ts";
import { limitParam } from "./fields.ts";

// runner 交付成果的响应里也有预览方式，所以定义在 common；这里再导出一次，网页和 server 照旧从 `@minibot/protocol/api` 取。
export type { FilePreview };

/**
 * server 上存着的一个文件（D2 的成果、D7 的附件共用）。`mime` 是存的时候定下的内容类型；`preview` 由 server 按 `mime` 和
 * 文件名定（1 MB 以内的文本类、HTML 和 Markdown 是 `text` / `html` / `markdown`，PDF 是 `pdf`，图片是 `image`），网页照它决定怎么打开。
 * 下载和预览的地址由网页按 `RawApi` 里 `GET /api/files/:id` 拼。
 */
export type FileRef = {
  id: string;
  name: string;
  size: number;
  mime: string;
  preview?: FilePreview;
};

/**
 * 一份成果（D2）：Bot 用 `deliver` 交付给团队的文件。`messageId` 是它所在的那条回复（所在的群聊被删、那条消息不在了时没有），
 * `chatId` 同理；`note` 是 Bot 写的一句说明。删除 Bot 时它的成果一起删；成员也可以单独删除。
 */
export type Deliverable = {
  id: string;
  botId: string;
  file: FileRef;
  note?: string;
  chatId?: string;
  messageId?: string;
  createdAt: number;
};

/**
 * `GET /api/deliverables` 的查询参数（D2，看板的「成果」先显示最近 50 条，往下接着取）：`before` 是上一页最后一份成果的 id，
 * 只取比它早的；`limit` 是最多几份（1～200）。都不写时返回全部。`before` 是不是现有的成果由 server 查库判断。
 */
export const deliverablesQuerySchema = z.object({
  before: z.string().optional(),
  limit: limitParam(200).optional(),
});

/** `GET /api/deliverables` 的查询参数，见 `deliverablesQuerySchema`。 */
export type DeliverablesQuery = z.infer<typeof deliverablesQuerySchema>;

/** `GET /api/files/usage` 的响应（PRD F-1）：server 上存着的全部文件（成果、附件、还没发出去的附件）一共几个、多少字节。 */
export type FileUsage = { count: number; bytes: number };
