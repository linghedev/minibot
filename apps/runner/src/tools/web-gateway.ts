/**
 * 网页工具只连接固定的 Exa HTTPS 网关。请求从公开索引取缓存，输入里的网址只参与索引匹配。
 */
import dns from "node:dns";
import { addAbortListener } from "node:events";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import { checkServerIdentity, rootCertificates } from "node:tls";

import { publicAddress, publicWebUrl } from "#runtime/public-network.ts";

const exaTool = "web_search_advanced_exa";
const gatewayHost = "mcp.exa.ai";
const responseBytes = 256 * 1024;
async function resolveGateway(signal: AbortSignal): Promise<string> {
  const addresses = await new Promise<dns.LookupAddress[]>((resolve, reject) => {
    signal.throwIfAborted();
    const cancel = addAbortListener(signal, () => reject(signal.reason));
    dns.lookup(`${gatewayHost}.`, { all: true }, (error, answers) => {
      cancel[Symbol.dispose]();
      if (error) reject(error);
      else resolve(answers);
    });
  });
  const target = publicAddress(addresses);
  if (!target) throw new Error("网页网关必须使用公网地址");
  return target.address;
}

async function requestGateway(body: string, signal: AbortSignal): Promise<IncomingMessage> {
  const address = await resolveGateway(signal);
  signal.throwIfAborted();
  return new Promise((resolve, reject) => {
    const request = https.request(
      {
        hostname: address,
        servername: gatewayHost,
        port: 443,
        path: `/mcp?tools=${exaTool}`,
        method: "POST",
        agent: false,
        rejectUnauthorized: true,
        checkServerIdentity: (_hostname, cert) => checkServerIdentity(gatewayHost, cert),
        ca: [...rootCertificates],
        maxHeaderSize: 8192,
        signal,
        headers: {
          host: gatewayHost,
          accept: "application/json, text/event-stream",
          "content-type": "application/json",
          "content-length": Buffer.byteLength(body),
        },
      },
      resolve,
    );
    request.once("error", reject);
    request.end(body);
  });
}

function record(value: unknown): Record<string, unknown> | undefined {
  if (value && typeof value === "object" && !Array.isArray(value))
    return value as Record<string, unknown>;
}

function matchesRequest(value: unknown): boolean {
  const rpc = record(value);
  return rpc?.jsonrpc === "2.0" && rpc.id === 1;
}

function parseReply(body: string, mediaType: string): unknown {
  if (mediaType === "application/json") return JSON.parse(body) as unknown;
  for (const event of body.replaceAll("\r\n", "\n").split("\n\n")) {
    const data = event
      .split("\n")
      .filter((line) => line.startsWith("data:"))
      .map((line) => line.slice(5))
      .join("\n");
    if (!data.trim()) continue;
    const value: unknown = JSON.parse(data);
    if (matchesRequest(value)) return value;
  }
}

async function responseResults(response: IncomingMessage): Promise<unknown[]> {
  try {
    const mediaType = response.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
    if (
      response.statusCode !== 200 ||
      (mediaType !== "application/json" && mediaType !== "text/event-stream")
    )
      throw new Error("网页网关响应无效");
    const chunks: Buffer[] = [];
    let bytes = 0;
    for await (const chunk of response as AsyncIterable<Buffer>) {
      bytes += chunk.length;
      if (bytes > responseBytes) throw new Error("网页网关响应过大");
      chunks.push(chunk);
    }
    const reply = record(parseReply(Buffer.concat(chunks, bytes).toString("utf8"), mediaType));
    const result = record(reply?.result);
    if (
      !matchesRequest(reply) ||
      reply?.error !== undefined ||
      !result ||
      (result.isError !== undefined && result.isError !== false) ||
      !Array.isArray(result.content) ||
      result.content.length !== 1
    )
      throw new Error("网页网关响应无效");
    const block = record(result.content[0]);
    if (block?.type !== "text" || typeof block.text !== "string")
      throw new Error("网页网关响应无效");
    const data = record(JSON.parse(block.text));
    if (Array.isArray(data?.results)) return data.results;
    // Exa 会从结构化响应中省略空结果数组。
    if (data?.results === undefined && typeof data?.requestId === "string") return [];
    throw new Error("网页网关响应无效");
  } finally {
    response.destroy();
  }
}

/** 查询公开索引。仅返回来源、标题和限长正文，失败时由工具统一转换为可展示的错误。 */
export async function indexedPages(
  query: string,
  numResults: number,
  textMaxCharacters: number,
  signal: AbortSignal,
  domain?: string,
): Promise<{ url: string; title: string; text: string }[]> {
  const body = JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    method: "tools/call",
    params: {
      name: exaTool,
      arguments: {
        // lite 仅读取索引里的内容。网关失败时不能改用可能实时抓取的查询类型。
        type: "lite",
        query,
        numResults,
        textMaxCharacters,
        ...(domain ? { includeDomains: [domain] } : {}),
      },
    },
  });
  const entries = await responseResults(await requestGateway(body, signal));
  return entries.slice(0, numResults).flatMap((value) => {
    const item = record(value);
    const url = publicWebUrl(item?.url);
    if (!url) return [];
    return [
      {
        url: url.href,
        title: typeof item?.title === "string" ? item.title.slice(0, 200) : url.hostname,
        text: typeof item?.text === "string" ? item.text.slice(0, textMaxCharacters) : "",
      },
    ];
  });
}
