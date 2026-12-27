/**
 * 文件的内容类型（D2、D7）：存文件时按开头的字节和文件名判断类型，不信上传方声明的（网页、runner 给的都不可信）。
 * 全部是不碰数据库的纯函数。存的时候用 `detectMime`（`files.service.ts`），网页上怎么打开由 `files.presenter.ts` 的 `filePreview` 按这里的分类决定，
 * 下载时按 `isTextMime` 给文字类型加上字符集（`files.routes.ts`）。
 *
 * 图片只认四种，并且要开头的字节对得上：SVG 能带脚本，一律不当图片。HTML、SVG、XML 能在浏览器里执行脚本，类型照实写，
 * 由预览和下载的那一层决定不让浏览器直接执行它们（`isActiveMime`）。
 */

/** 按开头的字节认的四种图片。 */
const IMAGE_SIGNATURES: [mime: string, test: (head: Buffer) => boolean][] = [
  [
    "image/png",
    (h) => h.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
  ],
  ["image/jpeg", (h) => h[0] === 0xff && h[1] === 0xd8 && h[2] === 0xff],
  ["image/gif", (h) => /^GIF8[79]a/.test(h.subarray(0, 6).toString("latin1"))],
  [
    "image/webp",
    (h) =>
      h.subarray(0, 4).toString("latin1") === "RIFF" &&
      h.subarray(8, 12).toString("latin1") === "WEBP",
  ],
];

// 别的常见二进制格式，按开头的字节认，只是为了下载时的类型写得对。
const BINARY_SIGNATURES: [mime: string, magic: Buffer][] = [
  ["application/pdf", Buffer.from("%PDF-")],
  ["application/zip", Buffer.from([0x50, 0x4b, 0x03, 0x04])],
  ["application/gzip", Buffer.from([0x1f, 0x8b])],
];

// 能读成文字的文件按扩展名给的类型；不在表里、但内容是 UTF-8 文字的是 `text/plain`。
// HTML、SVG、XML 能在浏览器里执行脚本，类型照实写；HTML 预览时仍按纯文本返回，由网页放进沙箱 iframe，SVG、XML 只能下载。
const TEXT_MIME_BY_EXT: Record<string, string> = {
  md: "text/markdown",
  markdown: "text/markdown",
  csv: "text/csv",
  tsv: "text/tab-separated-values",
  json: "application/json",
  jsonl: "application/jsonl",
  yaml: "application/yaml",
  yml: "application/yaml",
  html: "text/html",
  htm: "text/html",
  xhtml: "application/xhtml+xml",
  svg: "image/svg+xml",
  xml: "application/xml",
  js: "text/javascript",
  mjs: "text/javascript",
  css: "text/css",
};

/** 不预览的文字类型：浏览器会把它们当成页面或图形执行。 */
const ACTIVE_MIME = new Set([
  "text/html",
  "application/xhtml+xml",
  "image/svg+xml",
  "application/xml",
  "text/xml",
]);

/** 判断类型时读文件开头的这么多字节。 */
export const SNIFF_BYTES = 8192;

/** 这段字节是不是 UTF-8 的文字：没有 0 字节，按 UTF-8 解码不出错（结尾被截断的半个字符不算错）。 */
function isUtf8Text(head: Buffer, complete: boolean): boolean {
  if (head.includes(0)) return false;
  let bytes = head;
  if (!complete) {
    // 截断处可能正好落在一个多字节字符中间：退回到最后一个字符的开头之前。
    let end = head.length;
    for (let back = 1; back <= 3 && end - back >= 0; back++) {
      const byte = head[end - back]!;
      if ((byte & 0xc0) === 0x80) continue;
      if (byte >= 0xc0) end -= back;
      break;
    }
    bytes = head.subarray(0, end);
  }
  try {
    new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    return true;
  } catch {
    // 解码出错就是不是 UTF-8，这正是要判断的结果。
    return false;
  }
}

/**
 * 按文件开头的字节和文件名判断内容类型，不看上传方声明的类型（网页、runner 给的都不可信）。
 * 图片和几种常见的二进制格式按开头的字节认；其余的，内容是 UTF-8 文字时按扩展名给文字类型（不认识的扩展名是 `text/plain`），
 * 不是文字时是 `application/octet-stream`。
 * @param head 文件开头的最多 `SNIFF_BYTES` 个字节
 * @param complete `head` 是不是整个文件
 */
export function detectMime(name: string, head: Buffer, complete: boolean): string {
  for (const [mime, test] of IMAGE_SIGNATURES) if (test(head)) return mime;
  for (const [mime, magic] of BINARY_SIGNATURES)
    if (head.subarray(0, magic.length).equals(magic)) return mime;
  if (!isUtf8Text(head, complete)) return "application/octet-stream";
  const ext = /\.([^.]+)$/.exec(name)?.[1]?.toLowerCase() ?? "";
  return TEXT_MIME_BY_EXT[ext] ?? "text/plain";
}

/** 是不是按 UTF-8 存的文字类型（`detectMime` 给出的那些）。 */
export function isTextMime(mime: string): boolean {
  return mime.startsWith("text/") || Object.values(TEXT_MIME_BY_EXT).includes(mime);
}

/** 资料库筛选和预览共用的图片类型，只包含能按文件开头的字节识别的格式。 */
export const IMAGE_MIMES = IMAGE_SIGNATURES.map(([mime]) => mime);

/** 是不是 `detectMime` 按开头的字节认出的四种图片之一（PNG、JPEG、GIF、WebP）。 */
export function isImageMime(mime: string): boolean {
  return IMAGE_MIMES.includes(mime);
}

/** 是不是浏览器会当成页面或图形执行的文字类型（HTML、SVG、XML）：这些不按原来的类型给浏览器预览。 */
export function isActiveMime(mime: string): boolean {
  return ACTIVE_MIME.has(mime);
}
