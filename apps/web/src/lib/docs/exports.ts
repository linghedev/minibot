/**
 * 文档导入导出只使用本地文件。Markdown 固定为可读文本，HTML 包含离线阅读器，归档可导入其他宿主。
 */
import type { DocSnapshot } from "@minibot/doc";
import { DOC_ARCHIVE_MAX_BYTES } from "@minibot/doc";

const contentTypes = {
  html: "text/html;charset=utf-8",
  md: "text/markdown;charset=utf-8",
  mdoc: "application/zip",
};

/** 格式名也是下载文件的扩展名。 */
export type DocFormat = keyof typeof contentTypes;

/** 触发一次浏览器下载。只有 HTML 需要加载离线阅读器。 */
export async function downloadDoc(snapshot: DocSnapshot, format: DocFormat) {
  const { packDoc, offlineHtml, markdownDoc } = await import("@minibot/doc/archive");
  const data =
    format === "md"
      ? markdownDoc(snapshot)
      : format === "mdoc"
        ? await packDoc(snapshot)
        : offlineHtml(snapshot, (await import("virtual:minibot-doc-reader")).default);
  const blob = new Blob([data], { type: contentTypes[format] });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = snapshot.title.replace(/[\\/:*?"<>|]/g, "_") + "." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导入前先在浏览器中检查大小和归档完整性，服务端仍会独立做文档校验。 */
export async function importSnapshot(file: Blob) {
  if (file.size > DOC_ARCHIVE_MAX_BYTES) throw new Error("归档超过 16 MB");
  const { unpackDoc } = await import("@minibot/doc/archive");
  return unpackDoc(new Uint8Array(await file.arrayBuffer()), "offline");
}
