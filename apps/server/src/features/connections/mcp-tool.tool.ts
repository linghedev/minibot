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
import type { CallReply, CallSource } from "#core/hub/hub.ts";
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
 * 把 MCP 服务的调用结果变成交给模型的内容（PRD X-6）：文字拼在一起，超过 `RESULT_TEXT_MAX` 截断并写明；
 * 图片最多 `RESULT_IMAGES_MAX` 张、每张不超过 `RESULT_IMAGE_MAX_BYTES`，多的和超大的写成一行说明；别的内容也写成一行说明。
 * @param hidden 要抹掉的凭证
 * @throws 服务报告出错（`isError`）时抛 `Error`，`message` 是它给的文字（凭证已抹掉）：这不是 server 这边判断的业务错误，
 *   原样交给模型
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
  if (texts.length === 0 && result.structuredContent !== undefined)
    texts.push(JSON.stringify(result.structuredContent));
  let content = scrub([...texts, ...notes].join("\n"), credentials);
  if (content.length > RESULT_TEXT_MAX)
    content = `${content.slice(0, RESULT_TEXT_MAX)}\n…（结果太长，后面 ${content.length - RESULT_TEXT_MAX} 个字符没有带上）`;
  if (result.isError) throw new Error(content || "MCP 服务报告调用出错，没有给原因");
  return { content: content || "（工具没有返回内容）", ...(images.length > 0 && { images }) };
}

/**
 * 建 `mcp_tool` 的处理函数，在 `tools.ts` 里登记：按这次任务的工具清单找到是哪条连接的哪个工具，由 server 去调。
 * @returns 处理函数：返回交给模型的内容（凭证已抹掉）；这次任务没有这个工具、连接没连上、超时、服务报告出错时抛 `AppError`，
 *   原因交给模型
 */
export function mcpToolTool(connections: ConnectionsService) {
  return async (source: CallSource, args: McpToolArgs): Promise<CallReply> => {
    const { result, hidden } = await connections.callTool(source, args);
    return toolReply(result, hidden);
  };
}
