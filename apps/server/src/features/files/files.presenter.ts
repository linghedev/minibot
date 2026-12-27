/**
 * 把 `files` 表的一行转成接口里的 `FileRef`（D2 的成果、D7 的附件共用），以及网页上怎么打开它（`FileRef.preview`）。
 * 成果、附件、消息里的成果卡片、runner 下载附件时的类型和大小，都按这里给出的 `FileRef`。
 */
import { DOC_ARCHIVE_MAX_BYTES } from "@minibot/doc/schema";
import type { FilePreview, FileRef } from "@minibot/protocol/api";
import type { FileRow } from "./files.repository.ts";
import { isActiveMime, isImageMime, isTextMime } from "./mime.ts";

/** 文本类文件预览的上限：超过它的只能下载。 */
const PREVIEW_TEXT_MAX = 1024 * 1024;

/**
 * 按存下时判断的内容类型（`mime.ts` 的 `detectMime`）和大小决定网页上怎么打开（`FileRef.preview`）：PNG、JPEG、GIF、WebP 是图片；
 * Markdown 渲染；HTML 在隔离的 iframe 里渲染（仍按纯文本返回内容，不让浏览器直接当页面执行）；其余的文字类型按纯文本显示，
 * 超过 1 MB 的文字和 HTML 不预览。PDF 交给浏览器默认的 PDF 查看方式；SVG、XML 等能执行脚本的不预览，只能下载。
 * @returns 不能预览时返回 `undefined`
 */
export function filePreview(mime: string, size: number, name = ""): FilePreview | undefined {
  // 文件头和扩展名只用于选择预览器，阅读器还会校验整个归档。
  if (mime === "application/zip" && /\.mdoc$/i.test(name) && size <= DOC_ARCHIVE_MAX_BYTES)
    return "mdoc";
  if (isImageMime(mime)) return "image";
  if (mime === "application/pdf") return "pdf";
  if (mime === "text/html") return size <= PREVIEW_TEXT_MAX ? "html" : undefined;
  if (!isTextMime(mime) || isActiveMime(mime)) return undefined;
  if (size > PREVIEW_TEXT_MAX) return undefined;
  return mime === "text/markdown" ? "markdown" : "text";
}

/** 表里的一行变成接口里的 `FileRef`。不能预览的没有 `preview`。 */
export function fileRef(row: FileRow): FileRef {
  const preview = filePreview(row.mime, row.size, row.name);
  return {
    id: row.id,
    name: row.name,
    size: row.size,
    mime: row.mime,
    ...(preview && { preview }),
  };
}
