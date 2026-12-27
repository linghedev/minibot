/**
 * 文件的下载和预览（D2 实现，D7 的附件共用）：`GET /files/:id`，`inline=1` 时是预览，格式见 `@minibot/protocol/api` 的 `RawApi`；
 * 加上文件一共占多大的 `GET /files/usage`（PRD F-1，设置页的「团队」里显示）。挂在 `/api` 下，内容从 `files.service.ts` 的文件存储里流式读出。
 *
 * 安全上的几个选择：文件内容来自 Bot 所在的机器或成员的上传，和网页同源，浏览器直接打开它就能读到登录的 cookie 能读的一切。所以
 * - 只有 `FileRef.preview` 有值的（server 存的时候自己按内容判断的，见 `mime.ts` 的 `detectMime`、`files.presenter.ts` 的 `filePreview`）
 *   才按 `inline` 返回；其余的即使带了 `inline=1` 也按下载返回。
 * - 预览文字（含 Markdown、HTML）一律是 `text/plain; charset=utf-8`，浏览器不会把它当页面；图片只有 PNG、JPEG、GIF、WebP；PDF 按 `application/pdf` 内联返回，交给浏览器默认的 PDF 查看方式。
 * - 每个响应都带 `X-Content-Type-Options: nosniff`（不让浏览器自己猜类型）和不许执行任何东西的 `Content-Security-Policy`（`sandbox`）。
 * - 下载用 `Content-Disposition: attachment`，文件名同时给 ASCII 的 `filename` 和 UTF-8 的 `filename*`（RFC 6266），中文名也对。
 */
import { Readable } from "node:stream";
import type { FileUsage } from "@minibot/protocol/api";
import { Hono } from "hono";
import type { ApiEnv } from "#core/http/env.ts";
import type { FilesService } from "./files.service.ts";
import { isTextMime } from "./mime.ts";

/** 文件响应都带的 CSP：什么都不许加载和执行，图片预览时只许显示它自己。 */
const FILE_CSP = "default-src 'none'; img-src 'self'; style-src 'unsafe-inline'; sandbox";

/**
 * 拼 `Content-Disposition`：`filename` 是只有 ASCII 的退路（别的字符、引号、反斜杠换成 `_`），`filename*` 是 UTF-8 的原名。
 * @param type `attachment` 是下载，`inline` 是预览
 */
export function contentDisposition(type: "attachment" | "inline", name: string): string {
  // 控制字符和换行不能出现在响应头里；原名里有的话一律换掉。
  // oxlint-disable-next-line no-control-regex -- 要匹配的正是控制字符
  const clean = name.replace(/[\u0000-\u001f\u007f]/g, "_");
  const ascii = clean.replace(/[^\u0020-\u007e]|["\\]/g, "_");
  const encoded = encodeURIComponent(clean).replace(
    /['()*]/g,
    (c) => `%${c.charCodeAt(0).toString(16).toUpperCase()}`,
  );
  return `${type}; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}

/** 文件下载的两个接口。 */
export function createFilesRoutes(files: FilesService) {
  return (
    new Hono<ApiEnv>()
      // 要写在 `/files/:id` 前面，不然 `usage` 会被当成 id。
      .get("/files/usage", async (c) => c.json((await files.usage()) satisfies FileUsage))
      .get("/files/:id", async (c) => {
        const { file, stream } = await files.download(c.req.param("id"));
        // .mdoc 预览由阅读器取回原始归档后校验，始终按二进制附件返回。
        const inline =
          c.req.query("inline") === "1" && file.preview !== undefined && file.preview !== "mdoc";
        const type = inline
          ? file.preview === "image"
            ? file.mime
            : file.preview === "pdf"
              ? "application/pdf"
              : "text/plain; charset=utf-8"
          : isTextMime(file.mime)
            ? `${file.mime}; charset=utf-8`
            : file.mime;
        return new Response(Readable.toWeb(stream()) as ReadableStream, {
          headers: {
            "content-type": type,
            "content-length": String(file.size),
            "content-disposition": contentDisposition(inline ? "inline" : "attachment", file.name),
            "x-content-type-options": "nosniff",
            "content-security-policy": FILE_CSP,
            // 删掉之后不该再被取到，所以不让共享缓存存，浏览器自己也每次来问。
            "cache-control": "private, no-cache",
          },
        });
      })
  );
}
