/**
 * `mcp_tool` 在 server 这边的处理函数（D5）：模型调用连接提供的一个工具时，由 server 经它和 MCP 服务的连接去调
 * （`connections.service.ts` 的 `callTool`），再把 MCP 服务的结果写成交给模型的内容。
 */
import {
  type McpToolArgs,
  RESULT_IMAGE_MAX_BYTES,
  RESULT_IMAGES_MAX,
  RESULT_TEXT_MAX,
  type ResultImage,
} from "@minibot/protocol";
import { storable, type CallReply, type CallSource } from "#core/hub/hub.ts";
import type { ConnectionsService } from "./connections.service.ts";
import type { McpCallResult } from "./mcp-client.ts";
import { scrub } from "./rules.ts";

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

function containsCredential(encoded: string, credentials: string[]): boolean {
  const data = Buffer.from(encoded, "base64");
  return credentials.some((value) => data.includes(value));
}

/**
 * 把 MCP 服务的调用结果变成交给模型的内容（PRD X-6）：先合并并抹掉凭证，超长结果在发布预览之前由连接服务保存；
 * 图片最多 `RESULT_IMAGES_MAX` 张、每张不超过 `RESULT_IMAGE_MAX_BYTES`，多的和超大的写成一行说明；别的内容也写成一行说明。
 * @param hidden 要抹掉的凭证
 * @returns 服务报告出错时保留失败标志。原文和成功结果一样先去掉凭证，再交给调用方归档。
 */
export function toolReply(result: McpCallResult, hidden: Iterable<string>): CallReply {
  const credentials = [...hidden].filter(Boolean);
  const texts: string[] = [];
  const notes: string[] = [];
  const images: ResultImage[] = [];
  for (const item of result.content) {
    if (!isObject(item)) continue;
    if (item.type === "text" && typeof item.text === "string") texts.push(item.text);
    else if (item.type === "image" && typeof item.data === "string") {
      const mime = typeof item.mimeType === "string" ? item.mimeType : "image/png";
      const bytes = Math.floor((item.data.length * 3) / 4);
      if (!mime.startsWith("image/")) notes.push(`（返回了一项 ${mime} 内容，这里不能显示）`);
      else if (images.length >= RESULT_IMAGES_MAX)
        notes.push(`（还有一张图片没有带上：一次最多 ${RESULT_IMAGES_MAX} 张）`);
      else if (bytes > RESULT_IMAGE_MAX_BYTES)
        notes.push(`（还有一张图片没有带上：超过 ${RESULT_IMAGE_MAX_BYTES / 1024 / 1024} MB）`);
      else if (
        scrub(mime, credentials) !== mime ||
        scrub(item.data, credentials) !== item.data ||
        (credentials.length && containsCredential(item.data, credentials))
      )
        notes.push("（图片包含凭证，已省略）");
      else images.push({ mime, data: item.data });
    } else if (item.type === "resource" && isObject(item.resource)) {
      const { text, uri } = item.resource;
      if (typeof text === "string") texts.push(text);
      else notes.push(`（返回了一个资源 ${String(uri ?? "")}，不是文字，这里不能显示）`);
    } else if (item.type === "resource_link")
      notes.push(`（资源链接：${String(item.name ?? "")} ${String(item.uri ?? "")}）`);
    else notes.push(`（返回了一项 ${String(item.type)} 类型的内容，这里不能显示）`);
  }
  const structured = result.structuredContent;
  const plain = [...texts, ...notes].join("\n");
  const encoded =
    structured === undefined
      ? plain
      : !plain || plain === JSON.stringify(structured)
        ? JSON.stringify(structured)
        : JSON.stringify({ text: plain, structuredContent: structured });
  // 去除空字符后，原来断开的字串可能拼成凭证。
  const content = scrub(storable(scrub(encoded, credentials)), credentials);
  if (result.isError)
    return { isError: true, content: content || "MCP 服务报告调用出错，没有给原因" };
  return { content: content || "（工具没有返回内容）", ...(images.length > 0 && { images }) };
}

/**
 * 建 `mcp_tool` 的处理函数，在 `tools.ts` 里登记：按这次任务的工具清单找到是哪条连接的哪个工具，由 server 去调。
 * @returns 处理函数：返回交给模型的内容（凭证已抹掉）；这次任务没有这个工具、连接没连上、超时时抛 `AppError`，
 *   原因交给模型
 */
export function mcpToolTool(connections: ConnectionsService) {
  return async (source: CallSource, args: McpToolArgs): Promise<CallReply> => {
    const { result, hidden, store } = await connections.callTool(source, args);
    const reply = toolReply(result, hidden);
    if (reply.content.length <= RESULT_TEXT_MAX) return reply;
    return { ...reply, content: await store(reply.content), publicOutput: reply.content };
  };
}
