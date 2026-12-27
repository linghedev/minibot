/**
 * 文件的上限和预览方式，以及消息正文里引用 server 上一张图片的地址。runner 交付成果、下载附件，网页上传附件、发消息、显示正文，
 * 都按这里的取值和写法；server、runner 和网页都从这里取，不各写一份。
 */

/** 单个文件（成果、附件）的大小上限，字节。 */
export const FILE_MAX_BYTES = 20 * 1024 * 1024;

/** 一条消息最多带几个附件。 */
export const ATTACHMENTS_MAX = 10;

/**
 * 成果和附件的预览方式：`text` 按纯文本显示，`markdown` 渲染成 Markdown，`image` 显示成图片，
 * `html` 在允许脚本、但和网页不同源的沙箱 iframe 里渲染，`pdf` 打开浏览器默认的 PDF 查看方式。
 * `mdoc` 须先校验归档再用只读文档视图显示。不能预览的没有这个字段。
 */
export type FilePreview = "text" | "markdown" | "image" | "html" | "pdf" | "mdoc";

// server 上文件的 id 是 UUID，只认这些字符，地址里就没有要转义的字符。
const IMAGE_SRC = /^\/api\/files\/([A-Za-z0-9-]+)(?:\?inline=1)?$/;

/**
 * 消息正文里显示 server 上一张图片用的地址：`/api/files/<id>?inline=1`，和网页预览这个文件的地址相同。
 * Bot 交付图片后，runner 用它拼出 `![说明](地址)` 交给模型写进回复。
 */
export function fileImageSrc(fileId: string): string {
  return `/api/files/${encodeURIComponent(fileId)}?inline=1`;
}

/**
 * 正文里一张图片的地址指向 server 上的哪个文件。网页只显示这种图片：外部地址的图片一显示，看消息的每个人都会向那个网站发请求，
 * 被注入的指令可以让 Bot 把数据拼进地址里带出去。
 * @returns 文件 id；不是 `fileImageSrc` 给出的那种地址（不带 `?inline=1` 的也认）时返回 `undefined`
 */
export function fileIdOfImageSrc(src: string): string | undefined {
  return IMAGE_SRC.exec(src.trim())?.[1];
}
