/** 任务令牌只发给 Server。选择直接获取时由工作环境单独请求原网址，不使用成员的浏览器或登录状态。 */
import {
  WEB_TOOL_PATH,
  webToolResponseSchema,
  webUrlSchema,
  type WebToolRequest,
} from "@minibot/protocol";
import { Parser } from "htmlparser2";

/** 可以直接交给模型的错误，不包含请求头、响应正文或底层网络错误。 */
export class WebToolError extends Error {}

function htmlText(source: string): string {
  const hidden = new Set(["script", "style", "noscript", "template", "svg", "canvas"]);
  const blocks = new Set([
    "p",
    "div",
    "br",
    "article",
    "section",
    "h1",
    "h2",
    "h3",
    "h4",
    "h5",
    "h6",
    "li",
    "tr",
    "title",
    "pre",
    "hr",
  ]);
  let depth = 0;
  const parts: string[] = [];
  const parser = new Parser({
    onopentag(name) {
      if (hidden.has(name)) depth++;
      if (!depth && blocks.has(name)) parts.push("\n");
    },
    onclosetag(name) {
      if (hidden.has(name)) depth--;
      if (!depth && blocks.has(name)) parts.push("\n");
    },
    ontext(text) {
      if (!depth) parts.push(text);
    },
  });
  parser.end(source);
  return parts
    .join("")
    .split(/\n+/u)
    .map((line) => line.replace(/\s+/gu, " ").trim())
    .filter(Boolean)
    .join("\n");
}

async function readPage(url: string, signal: AbortSignal) {
  const response = await fetch(url, {
    signal,
    headers: { accept: "text/html, text/plain, application/json, application/xml, text/*" },
  });
  const type = response.headers.get("content-type")?.toLowerCase() ?? "";
  const media = type.split(";")[0]!.trim();
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new WebToolError(`网页返回 HTTP ${response.status}，无法取得正文。`);
  }
  if (media && !media.startsWith("text/") && !/[/+](?:json|xml)$/u.test(media)) {
    await response.body.cancel();
    throw new WebToolError("直接获取只支持 HTML 和文本，无法读取此文件。");
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > 4 * 1024 * 1024) throw new WebToolError("网页超过 4 MB，无法直接获取。");
    chunks.push(chunk);
  }
  const charset = /charset\s*=\s*["']?([\w-]+)/iu.exec(type)?.[1];
  const source = new TextDecoder(charset).decode(Buffer.concat(chunks, size));
  const text =
    media === "text/html" || media === "application/xhtml+xml" ? htmlText(source) : source;
  return text
    .trim()
    .slice(0, 20_000)
    .replace(/[\uD800-\uDBFF]$/u, "");
}

/** 每次查询从服务端读取当前选择。只有获取网页时可以返回直接读取指令。 */
export async function queryWeb(
  options: { serverUrl: string; token: string },
  input: WebToolRequest,
  signal: AbortSignal,
) {
  const response = await fetch(`${options.serverUrl}${WEB_TOOL_PATH}`, {
    method: "POST",
    signal,
    redirect: "error",
    headers: { "content-type": "application/json", authorization: `Bearer ${options.token}` },
    body: JSON.stringify(input),
  });
  const body: unknown = await response.json();
  if (!response.ok) {
    if (typeof body === "object" && body && "error" in body && typeof body.error === "string")
      throw new WebToolError(body.error);
    throw new WebToolError("无法取得网页工具设置。");
  }
  const data = webToolResponseSchema.parse(body);
  if (data.kind === "results") {
    if (
      data.results.length !== (input.kind === "search" ? input.queries.length : input.urls.length)
    )
      throw new Error("结果数不匹配");
    return data.results;
  }
  if (input.kind !== "fetch") throw new Error("搜索不支持直接获取");
  return Promise.all(
    input.urls.map(async (url) => [
      { url, title: "", text: await readPage(webUrlSchema.parse(url), signal) },
    ]),
  );
}
