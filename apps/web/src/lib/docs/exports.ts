/**
 * 文档导入导出只使用本地文件。HTML 包含完整的离线阅读器，归档可以交给其他宿主验证。
 */
import type { DocSnapshot } from "@minibot/doc";
import { portableDoc } from "@minibot/doc";

/** 触发一次浏览器下载。在线链接、请求和宿主可执行能力均不附在文件里。 */
export async function downloadDoc(snapshot: DocSnapshot, format: "mdoc" | "html") {
  const { packDoc, offlineHtml } = await import("@minibot/doc/archive");
  const data =
    format === "mdoc"
      ? await packDoc(snapshot)
      : offlineHtml(snapshot, (await import("virtual:minibot-doc-reader")).default);
  const blob = new Blob([data], {
    type: format === "mdoc" ? "application/zip" : "text/html;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const link = document.createElement("a");
  link.href = url;
  link.download = snapshot.title.replace(/[\\/:*?"<>|]/g, "_") + "." + format;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** 导入前先在浏览器中检查大小和归档完整性，服务端仍会独立做文档校验。 */
export async function importSnapshot(file: File) {
  if (file.size > 16 * 1024 * 1024) throw new Error("归档超过 16 MB");
  const { unpackDoc } = await import("@minibot/doc/archive");
  return portableDoc(await unpackDoc(new Uint8Array(await file.arrayBuffer())));
}
