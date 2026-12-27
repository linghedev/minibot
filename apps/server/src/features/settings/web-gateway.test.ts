/** 用合成响应核对提供方请求格式，禁止将密钥转给重定向地址或任务。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { WEB_RESPONSE_BYTES, webToolResponseSchema } from "@minibot/protocol";
import type { WebSettingsInput } from "@minibot/protocol/api";
import { queryWeb } from "./web-gateway.ts";

const signal = new AbortController().signal;
const url = "http://site.lan/page?q=1";
const search = { kind: "search" as const, queries: ["查询"], count: 2 };
const read = { kind: "fetch" as const, urls: [url] };
const apiKey = "secret-key-value";
const baseUrl = "http://127.0.0.1:8585/api";
const id = randomUUID();
const provider = { id, name: "团队", baseUrl, apiKey, kind: "deepseek" as const };
const config: WebSettingsInput = { revision: 1, search: "auto", fetch: id, providers: [provider] };
const page = { url, title: "网页", text: "正文" };

test("内置 Exa 解析事件流和空结果，只从缓存返回匹配地址", async (t) => {
  const requests: unknown[] = [];
  const replies = [
    { results: [page] },
    { results: [{ ...page, url: "https://other.site/" }, page] },
    { requestId: "empty" },
  ];
  t.mock.method(globalThis, "fetch", async (endpoint: string, options: RequestInit) => {
    assert.equal(endpoint, "https://mcp.exa.ai/mcp?tools=web_search_advanced_exa");
    assert.equal(new Headers(options.headers).get("authorization"), null);
    const request = JSON.parse(String(options.body)) as { params: { arguments: unknown } };
    requests.push(request.params.arguments);
    const payload = JSON.stringify({
      jsonrpc: "2.0",
      id: 1,
      result: { content: [{ type: "text", text: JSON.stringify(replies.shift()) }] },
    });
    return new Response(": keepalive\r\n\r\nevent: message\r\ndata: " + payload + "\r\n\r\n", {
      headers: { "content-type": "text/event-stream" },
    });
  });
  assert.deepEqual(await queryWeb(null, read, signal), { kind: "direct" });
  const found = { kind: "results", results: [[page]] };
  assert.deepEqual(await queryWeb(null, search, signal), found);
  assert.deepEqual(await queryWeb({ ...config, fetch: "exa" }, read, signal), found);
  assert.deepEqual(await queryWeb({ ...config, search: "exa" }, search, signal), {
    kind: "results",
    results: [[]],
  });
  assert.deepEqual(requests[0], {
    type: "lite",
    query: "查询",
    numResults: 2,
    textMaxCharacters: 1200,
  });
});

test("不同提供方分别使用自己的地址、凭证和请求格式，统一搜索和正文结果", async (t) => {
  const queue: [string, unknown, unknown, string?][] = [
    [
      "search",
      { query: "查询", count: 2 },
      { results: [{ title: page.title, url, summary: "正文" }] },
    ],
    ["fetch", { url }, { title: "网页", content: "正文" }],
    [
      "search",
      { query: "查询", max_results: 2 },
      { results: [{ url, title: "网页", content: "正文" }] },
    ],
    ["extract", { urls: [url] }, { results: [{ url, title: "网页", raw_content: "正文" }] }],
    [
      "search",
      { query: "查询", numResults: 2, contents: { text: { maxCharacters: 1200 } } },
      { results: [page] },
      "exa",
    ],
    [
      "contents",
      { urls: [url], text: { maxCharacters: WEB_RESPONSE_BYTES } },
      { results: [page] },
      "exa",
    ],
    [
      "search?" + new URLSearchParams({ q: "查询", format: "json" }),
      undefined,
      { results: [{ url, title: "网页", content: "正文" }] },
      "searxng",
    ],
  ];
  t.mock.method(globalThis, "fetch", async (endpoint: string, options: RequestInit) => {
    const [path, body, response, kind] = queue.shift()!;
    assert.equal(endpoint, baseUrl + "/" + path);
    assert.equal(options.redirect, "error");
    const headers = new Headers(options.headers);
    assert.equal(headers.get("authorization"), kind ? null : "Bearer " + apiKey);
    assert.equal(headers.get("x-api-key"), kind === "exa" ? apiKey : null);
    assert.deepEqual(options.body ? JSON.parse(String(options.body)) : undefined, body);
    return Response.json(response);
  });
  for (const kind of ["deepseek", "tavily", "exa", "searxng"] as const) {
    const options = { ...config, providers: [{ ...provider, kind }] };
    const expected = { kind: "results", results: [[page]] };
    assert.deepEqual(await queryWeb(options, search, signal), expected);
    if (kind !== "searxng") assert.deepEqual(await queryWeb(options, read, signal), expected);
  }
  assert.equal(queue.length, 0);
});

test("不转发提供方的错误、过大响应或回显的密钥，失败时不擅自切换提供方", async (t) => {
  const responses = [
    new Response(apiKey, { status: 401 }),
    new Response("x".repeat(2 * 1024 * 1024 + 1)),
    Response.json({ results: [{ url, title: apiKey }] }),
    Response.json({ error: apiKey }),
  ];
  const mock = t.mock.method(globalThis, "fetch", async () => responses.shift()!);
  for (let i = 0; i < 4; i++) {
    await assert.rejects(
      queryWeb(config, search, signal),
      (error) => error instanceof Error && !error.message.includes(apiKey),
    );
  }
  assert.equal(mock.mock.callCount(), 4);
});

test("第三方返回的正文超过两万字仍完整交给工作环境，最后的密钥也受检查", async (t) => {
  const body = "长正文".repeat(12_000) + "结尾编号 MB8426";
  let content = body;
  t.mock.method(globalThis, "fetch", async () => Response.json({ title: "长文", content }));
  const pages = webToolResponseSchema.parse(await queryWeb(config, read, signal));
  assert.equal(pages.kind, "results");
  assert.equal(pages.results[0]?.[0]?.text, body);
  content = body + apiKey;
  await assert.rejects(queryWeb(config, read, signal), /无法读取网页提供方的响应/);
});
