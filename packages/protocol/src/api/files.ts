/**
 * server 上存着的文件：D2 的成果、D7 的附件共用的文件信息，成果，以及全部文件占了多大。
 * 文件的下载、预览和上传不是 JSON 接口，路径见 `endpoints.ts` 的 `RawApi`。成果列表的查询参数写成 zod schema，server 用它校验。
 */
import { z } from "zod";
import type { FilePreview } from "#common/files.ts";
import { limitParam, textField } from "./fields.ts";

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
 * 一份成果（D2）：Bot 用 `deliver` 交付给团队的文件。删除 Bot 后保留成果、交付者的 `botId` 和交付时的 `botName`。
 * `messageId` 和 `chatId` 指向原回复和对话，删除后省略对应字段。`note` 是 Bot 写的一句说明。
 */
export type Deliverable = {
  id: string;
  botId: string;
  botName: string;
  file: FileRef;
  note?: string;
  chatId?: string;
  messageId?: string;
  createdAt: number;
};

/**
 * `q` 匹配文件名或说明，团队资料库还匹配交付者名称。`kind` 区分可预览的图片和其他文件。
 * 先筛选再分页，`before` 是上一页最后一份成果的 id，`limit` 是最多几份（1～200）。不传参数时返回全部成果。
 */
export const deliverablesQuerySchema = z.object({
  q: textField("搜索内容", { max: 100, min: 0 })
    .refine((q) => !q.includes("\0"), "搜索内容包含无效字符")
    .optional(),
  kind: z.enum(["image", "file"], { error: "资料类型要是 image 或 file" }).optional(),
  before: z
    .string()
    .refine((id) => !id.includes("\0"), "before 不是现有的成果")
    .optional(),
  limit: limitParam(200).optional(),
});

/** 资料库列表的查询参数，见 `deliverablesQuerySchema`。 */
export type DeliverablesQuery = z.infer<typeof deliverablesQuerySchema>;

/** `GET /api/files/usage` 的响应（PRD F-1）：server 上存着的全部文件（成果、附件、还没发出去的附件）一共几个、多少字节。 */
export type FileUsage = { count: number; bytes: number };

/** 版本地址使用文件编号或文档编号加提交序号，后续更新不改变链接。 */
export type ArtifactVersion = {
  id: string;
  title: string;
  createdAt: number;
  botId: string | null;
  botName: string | null;
  initiator: string | null;
  source: { chatId: string; messageId: string; name: string; botId: string | null } | null;
  content: { kind: "file"; file: FileRef } | { kind: "doc"; docId: string; seq: number };
};

/** 一个项目归档项包含从新到旧的全部版本。 */
export type Artifact = { key: string; project: string; versions: ArtifactVersion[] };

/** 清空项目名会取消归档。 */
export const artifactProjectSchema = z.object({
  key: z.string().regex(/^[a-f0-9]{64}$/),
  project: textField("项目名称", { min: 0, max: 60 }).refine(
    (value) => !value.includes("\0"),
    "项目名称包含无效字符",
  ),
});

/** 项目归档请求。 */
export type ArtifactProject = z.infer<typeof artifactProjectSchema>;
