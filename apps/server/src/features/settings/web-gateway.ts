/** 用团队选择的网页服务执行一批查询。提供方密钥只发给配置的地址，原始响应和错误不传给任务。 */
import {
  WEB_RESPONSE_BYTES,
  webUrlSchema,
  type WebToolRequest,
  type WebToolResponse,
} from "@minibot/protocol";
import { defaultWebSettings, type WebSettingsInput } from "@minibot/protocol/api";
import { z } from "zod";
import { AppError } from "#core/errors.ts";

type Provider = WebSettingsInput["providers"][number];
type Page = { title: string; url: string; text: string };
const resultSchema = z.object({
  url: z.string(),
  title: z.string().nullish(),
  text: z.string().nullish(),
  content: z.string().nullish(),
  raw_content: z.string().nullish(),
  summary: z.string().nullish(),
  snippet: z.string().nullish(),
});
const listSchema = z.object({ results: z.array(z.unknown()) });
const rpcSchema = z.object({
  jsonrpc: z.literal("2.0"),
  id: z.literal(1),
  error: z.never().optional(),
  result: z.object({
    isError: z.literal(false).optional(),
    content: z.tuple([z.object({ type: z.literal("text"), text: z.string() })]),
  }),
});
const exaTool = "web_search_advanced_exa";

function exaResults(body: string, stream: boolean): unknown[] {
  const messages = stream
    ? body
        .replaceAll("\r\n", "\n")
        .split("\n\n")
        .map((event) =>
          event
            .split("\n")
            .filter((line) => line.startsWith("data:"))
            .map((line) => line.slice(5))
            .join("\n"),
        )
    : [body];
  for (const message of messages) {
    if (!message.trim()) continue;
    const rpc = rpcSchema.safeParse(JSON.parse(message));
    if (!rpc.success) continue;
    const payload: unknown = JSON.parse(rpc.data.result.content[0].text);
    // Exa 的空结果可能只有请求编号。
    if (
      z.object({ requestId: z.string(), results: z.never().optional() }).safeParse(payload).success
    )
      return [];
    return listSchema.parse(payload).results;
  }
  throw new Error("Exa 没有返回结果");
}

async function request(
  endpoint: string,
  body: object | undefined,
  headers: Record<string, string>,
  signal: AbortSignal,
) {
  const response = await fetch(endpoint, {
    signal,
    redirect: "error",
    headers: {
      accept: "application/json",
      ...headers,
      ...(body && { "content-type": "application/json" }),
    },
    ...(body && { method: "POST", body: JSON.stringify(body) }),
  });
  const stream =
    response.headers.get("content-type")?.split(";")[0]?.trim() === "text/event-stream";
  if (!response.ok || !response.body) {
    await response.body?.cancel();
    throw new AppError(
      "invalid",
      `网页提供方返回 HTTP ${response.status}，请检查服务地址、密钥和额度`,
    );
  }
  const chunks: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of response.body) {
    size += chunk.byteLength;
    if (size > WEB_RESPONSE_BYTES) throw new Error("网页提供方响应过大");
    chunks.push(chunk);
  }
  return { body: Buffer.concat(chunks, size).toString("utf8"), stream };
}

async function lookup(
  provider: Provider | undefined,
  input: string,
  count: number,
  read: boolean,
  signal: AbortSignal,
): Promise<Page[]> {
  let rows: unknown[];
  if (!provider) {
    const { body, stream } = await request(
      `https://mcp.exa.ai/mcp?tools=${exaTool}`,
      {
        jsonrpc: "2.0",
        id: 1,
        method: "tools/call",
        params: {
          name: exaTool,
          arguments: {
            type: "lite",
            query: input,
            numResults: read ? 5 : count,
            textMaxCharacters: read ? WEB_RESPONSE_BYTES : 1200,
            ...(read && { includeDomains: [new URL(input).hostname] }),
          },
        },
      },
      { accept: "application/json, text/event-stream" },
      signal,
    );
    rows = exaResults(body, stream);
  } else {
    const { kind, baseUrl, apiKey } = provider;
    const headers: Record<string, string> = {};
    if (kind !== "searxng") {
      if (!apiKey) throw new Error("缺少密钥");
      if (kind === "exa") headers["x-api-key"] = apiKey;
      else headers.authorization = `Bearer ${apiKey}`;
    }
    let path = "search";
    let params: object | undefined;
    switch (kind) {
      case "searxng":
        if (read) throw new Error("SearXNG 只支持搜索");
        path += `?${new URLSearchParams({ q: input, format: "json" })}`;
        break;
      case "deepseek":
        if (read) path = "fetch";
        params = read ? { url: input } : { query: input, count };
        break;
      case "tavily":
        if (read) path = "extract";
        params = read ? { urls: [input] } : { query: input, max_results: count };
        break;
      case "exa":
        if (read) path = "contents";
        params = read
          ? { urls: [input], text: { maxCharacters: WEB_RESPONSE_BYTES } }
          : { query: input, numResults: count, contents: { text: { maxCharacters: 1200 } } };
        break;
    }
    const { body } = await request(`${baseUrl}/${path}`, params, headers, signal);
    const json: unknown = JSON.parse(body);
    rows =
      kind === "deepseek" && read
        ? [
            {
              url: input,
              ...z.object({ title: z.string().nullish(), content: z.string() }).parse(json),
            },
          ]
        : listSchema.parse(json).results;
  }

  const pages: Page[] = [];
  for (const row of rows) {
    const result = resultSchema.safeParse(row);
    if (!result.success || !webUrlSchema.safeParse(result.data.url).success) continue;
    const item = result.data;
    const url = new URL(item.url);
    url.hash = "";
    if (!webUrlSchema.safeParse(url.href).success || (read && !provider && url.href !== input))
      continue;
    const body =
      item.raw_content || item.text || item.summary || item.content || item.snippet || "";
    const text = read ? body : body.slice(0, 1200);
    if (read && !text.trim()) continue;
    const page = { url: url.href, title: (item.title || url.hostname).slice(0, 200), text };
    const key = provider?.apiKey;
    if (key && Object.values(page).some((value) => value.includes(key)))
      throw new Error("响应含有密钥");
    pages.push(page);
    if (pages.length === count) break;
  }
  return pages;
}

/** 只有选中直接获取时才由工作环境访问原网址。第三方失败不切换服务，以免查询内容被转发给额外的提供方。 */
export async function queryWeb(
  settings: WebSettingsInput | null,
  input: WebToolRequest,
  signal: AbortSignal,
): Promise<WebToolResponse> {
  const config: WebSettingsInput = settings ?? defaultWebSettings;
  const choice = config[input.kind];
  if (choice === "direct" && input.kind === "fetch") return { kind: "direct" };
  const provider =
    choice === "auto" ? config.providers[0] : config.providers.find((p) => p.id === choice);
  if (!provider && choice !== "auto" && choice !== "exa")
    throw new AppError("invalid", "请重新选择网页提供方");
  const pending = new AbortController();
  const requestSignal = AbortSignal.any([signal, AbortSignal.timeout(14_000), pending.signal]);
  try {
    const inputs = input.kind === "search" ? input.queries : input.urls;
    const results = await Promise.all(
      inputs.map((value) =>
        lookup(
          provider,
          value,
          input.kind === "search" ? input.count : 1,
          input.kind === "fetch",
          requestSignal,
        ),
      ),
    );
    return { kind: "results", results };
  } catch (err) {
    if (err instanceof AppError) throw err;
    throw new AppError("invalid", "无法读取网页提供方的响应，请检查团队的网页设置和网络连接");
  } finally {
    pending.abort();
  }
}
