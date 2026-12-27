/** 用合成的 DNS 和 HTTPS 响应检查网页工具。测试期间不会发出真实请求。 */
import assert from "node:assert/strict";
import dns from "node:dns";
import { EventEmitter, once } from "node:events";
import type { IncomingMessage } from "node:http";
import https from "node:https";
import os from "node:os";
import { PassThrough } from "node:stream";
import { test, type TestContext } from "node:test";
import { webTools } from "./web.ts";

type RequestBody = { params: { arguments: { query: string } } };
type Fixture = { chunks?: (string | Buffer)[]; mediaType?: string; status?: number };

function envelope(value: unknown): string {
  return JSON.stringify({
    jsonrpc: "2.0",
    id: 1,
    result: { content: [{ type: "text", text: JSON.stringify(value) }] },
  });
}

function fakeGateway(
  t: TestContext,
  reply: (request: RequestBody) => Fixture,
  addresses: dns.LookupAddress[] = [{ address: "8.8.8.8", family: 4 }],
) {
  const queries: RequestBody[] = [];
  const responses: PassThrough[] = [];
  const dnsCalls = t.mock.method(
    dns,
    "lookup",
    (
      host: string,
      options: { all: boolean },
      callback: (error: null, addresses: dns.LookupAddress[]) => void,
    ) => {
      assert.equal(host, "mcp.exa.ai.");
      assert.deepEqual(options, { all: true });
      queueMicrotask(() => callback(null, addresses));
    },
  );
  const httpsCalls = t.mock.method(
    https,
    "request",
    (options: https.RequestOptions, receive: (response: IncomingMessage) => void) => {
      const request = new EventEmitter();
      return Object.assign(request, {
        end(body: string) {
          assert.equal(options.hostname, "8.8.8.8");
          assert.equal(options.servername, "mcp.exa.ai");
          assert.equal(options.port, 443);
          assert.equal(options.method, "POST");
          assert.equal(options.path, "/mcp?tools=web_search_advanced_exa");
          assert.equal(options.agent, false);
          assert.equal(options.rejectUnauthorized, true);
          assert.deepEqual(options.headers, {
            host: "mcp.exa.ai",
            accept: "application/json, text/event-stream",
            "content-type": "application/json",
            "content-length": Buffer.byteLength(body),
          });
          const parsed = JSON.parse(body) as RequestBody;
          queries.push(parsed);
          const fixture = reply(parsed);
          const stream = Object.assign(new PassThrough(), {
            statusCode: fixture.status ?? 200,
            headers: {
              "content-type": fixture.mediaType ?? "application/json",
              location: "http://127.0.0.1/marker",
            },
          });
          responses.push(stream);
          receive(stream as unknown as IncomingMessage);
          options.signal?.addEventListener(
            "abort",
            () => {
              request.emit("error", options.signal?.reason);
              stream.destroy();
            },
            { once: true },
          );
          if (fixture.chunks) {
            for (const chunk of fixture.chunks) stream.write(chunk);
            stream.end();
          }
        },
      });
    },
  );
  return { queries, responses, dnsCalls, httpsCalls };
}

function session(history: Parameters<typeof webTools>[0]["history"] = []) {
  const entries: { customType: string; data: unknown }[] = [];
  const tools = webTools({ history, save: (entry) => entries.push(entry) });
  async function execute(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool);
    const output = await tool.execute(args, signal);
    assert.equal(typeof output, "string");
    return String(output);
  }
  return { entries, execute };
}

function responseId(output: string): string {
  const id = /^responseId ([\w-]+)\n/.exec(output)?.[1];
  assert.ok(id);
  return id;
}

test("搜索结果经当前会话保存，按编号立即读取和恢复", async (t) => {
  const marker = "缓存末尾的合成标记";
  const gateway = fakeGateway(t, ({ params }) => ({
    mediaType: "text/event-stream",
    chunks: [
      ": keepalive\r\n\r\nevent: message\r\ndata: ",
      envelope({
        results: [
          {
            url: "https://example.com/page",
            title: params.arguments.query,
            text: "公开摘录".repeat(100) + marker,
          },
        ],
      }),
      "\r\n\r\n",
    ],
  }));
  const first = session();
  const summary = await first.execute("web_search", {
    queries: ["第一项", "第二项"],
    numResults: 2,
  });
  assert.match(summary, /查询 1 · 第二项/);
  assert.doesNotMatch(summary, new RegExp(marker));
  assert.deepEqual(
    gateway.queries.map((call) => call.params.arguments),
    [
      { type: "lite", query: "第一项", numResults: 2, textMaxCharacters: 1200 },
      { type: "lite", query: "第二项", numResults: 2, textMaxCharacters: 1200 },
    ],
  );
  assert.equal(first.entries[0]?.customType, "web-search-results");
  const id = responseId(summary);
  const get = { responseId: id, queryIndex: 1 };
  assert.match(await first.execute("get_search_content", get), new RegExp(marker));
  assert.match(
    await session(first.entries).execute("get_search_content", { ...get, limit: 3 }),
    /^第二项\n\n下一段从 offset 3/,
  );
  await assert.rejects(session().execute("get_search_content", get), /本次对话没有这条搜索结果/);
  assert.equal(gateway.httpsCalls.mock.callCount(), 2);
});

test("只恢复当前会话里旧版本内联保存的查询结果", async (t) => {
  const gateway = fakeGateway(t, () => {
    throw new Error("读取会话结果时不应调用网关");
  });
  const old = session([
    {
      customType: "web-search-results",
      data: {
        id: "r1",
        type: "search",
        queries: [{ query: "气温", answer: "午间 25 度", results: [], error: null }],
      },
    },
    {
      customType: "web-search-results",
      data: { id: "r3", type: "fetch", fetchCache: { key: "/dev/null" } },
    },
  ]);
  assert.equal(
    await old.execute("get_search_content", { responseId: "r1", queryIndex: 0 }),
    "午间 25 度",
  );
  await assert.rejects(
    old.execute("get_search_content", { responseId: "r2" }),
    /本次对话没有这条搜索结果/,
  );
  await assert.rejects(
    old.execute("get_search_content", { responseId: "r3", urlIndex: 0 }),
    /没有对应的网址编号/,
  );
  assert.equal(gateway.dnsCalls.mock.callCount(), 0);
});

test("抓取前验证整批网址，拒绝配置或超出范围的参数", async (t) => {
  const gateway = fakeGateway(t, () => {
    throw new Error("无效参数不应调用网关");
  });
  const { execute } = session();
  const invalidUrls = [
    "file:///tmp/marker",
    "/tmp/marker",
    "https://127.0.0.1/a",
    "https://0x7f000001",
    "https://[::1]/a",
    "https://169.254.169.254/a",
    "https://intranet/a",
    "https://host.internal/a",
    "https://user:password@example.com/a",
    "http://example.com/a",
    "https://example.com:8080/a",
    "https://example.com/a?token=synthetic",
    "https://example.com/a?",
  ];
  for (const url of invalidUrls) {
    await assert.rejects(
      execute("fetch_content", { urls: ["https://example.com/good", url] }),
      /公网 HTTPS/,
    );
  }
  for (const args of [
    { query: "合成资料", proxy: "http://127.0.0.1" },
    { query: "合成资料", provider: "自定义" },
    { query: "合成资料", numResults: 100 },
    { queries: ["一", "二", "三", "四"] },
  ])
    await assert.rejects(execute("web_search", args), /参数无效/);
  assert.equal(gateway.dnsCalls.mock.callCount(), 0);
});

test("抓取只返回缓存中与输入网址完全匹配的正文", async (t) => {
  const gateway = fakeGateway(t, ({ params }) => ({
    chunks: [
      envelope({
        results: [
          { url: "https://example.com/other", title: "另一页", text: "别的内容" },
          ...(params.arguments.query.endsWith("/exact")
            ? [{ url: "https://example.com/exact", title: "该网页", text: "匹配的合成正文" }]
            : []),
        ],
      }),
    ],
  }));
  const current = session();
  const result = await current.execute("fetch_content", {
    urls: ["https://example.com/exact#section", "https://example.com/missing"],
  });
  assert.match(result, /匹配的合成正文/);
  assert.match(result, /没有与该网址匹配的缓存正文/);
  assert.doesNotMatch(result, /别的内容/);
  assert.deepEqual(gateway.queries[0]?.params.arguments, {
    type: "lite",
    query: "https://example.com/exact",
    numResults: 5,
    textMaxCharacters: 4000,
    includeDomains: ["example.com"],
  });
  assert.match(
    await current.execute("get_search_content", { responseId: responseId(result), urlIndex: 0 }),
    /匹配的合成正文/,
  );
});

test("网关 DNS 含内网、保留或本机接口地址时拒绝建立连接", async (t) => {
  const addresses: dns.LookupAddress[] = [{ address: "8.8.8.8", family: 4 }];
  const gateway = fakeGateway(
    t,
    () => {
      throw new Error("不允许连接");
    },
    addresses,
  );
  t.mock.method(os, "networkInterfaces", () => ({
    fixture: [{ family: "IPv4", address: "9.9.9.9" }],
  }));
  const { execute } = session();
  for (const target of [
    { address: "127.0.0.1", family: 4 },
    { address: "169.254.169.254", family: 4 },
    { address: "9.9.9.9", family: 4 },
    { address: "fc00::1", family: 6 },
    { address: "::ffff:127.0.0.1", family: 6 },
  ]) {
    addresses[1] = target;
    await assert.rejects(execute("web_search", { query: "合成资料" }), /无法从网页网关取得结果/);
  }
  assert.equal(gateway.httpsCalls.mock.callCount(), 0);
});

test("来源核查返回摘录，拒绝重定向、过大的响应和原始网关错误", async (t) => {
  const source = { url: "https://example.com/source", title: "资料来源", text: "供核查的合成摘录" };
  const marker = "网关错误里的私有标记";
  const gateway = fakeGateway(t, ({ params }) => {
    switch (params.arguments.query) {
      case "查证":
        return {
          chunks: [envelope({ results: [source, { url: "file:///tmp/private", text: marker }] })],
        };
      case "重定向":
        return { status: 302, chunks: [marker] };
      case "过大":
        return { chunks: [Buffer.alloc(256 * 1024 + 1)] };
      default:
        return { chunks: [JSON.stringify({ jsonrpc: "2.0", id: 1, error: { message: marker } })] };
    }
  });
  const current = session();
  const evidence = await current.execute("source_check", { claim: "查证" });
  assert.match(evidence, /https:\/\/example.com\/source\n供核查的合成摘录/);
  assert.doesNotMatch(evidence, new RegExp(marker));
  for (const query of ["重定向", "过大", "错误"]) {
    await assert.rejects(current.execute("web_search", { query }), {
      message: "无法从网页网关取得结果。",
    });
  }
  assert.equal(current.entries.length, 1);
  assert.equal(gateway.httpsCalls.mock.callCount(), 4);
  assert.ok(gateway.responses.every((response) => response.destroyed));
});

test("取消和超时会结束正在读取的响应，未完成的结果不保存", async (t) => {
  const deadline = new AbortController();
  t.mock.method(AbortSignal, "timeout", (ms: number) => {
    assert.equal(ms, 15_000);
    return deadline.signal;
  });
  const started = new EventEmitter();
  const gateway = fakeGateway(t, () => {
    queueMicrotask(() => started.emit("reading"));
    return {};
  });
  const current = session();

  const caller = new AbortController();
  const readingFirst = once(started, "reading");
  const canceled = current.execute("web_search", { query: "即将取消的合成查询" }, caller.signal);
  await readingFirst;
  caller.abort(new Error("私有取消原因"));
  await assert.rejects(canceled, { name: "AbortError", message: "网页工具已取消。" });

  const readingSecond = once(started, "reading");
  const timedOut = current.execute("web_search", { query: "即将超时的合成查询" });
  await readingSecond;
  deadline.abort();
  await assert.rejects(timedOut, { message: "网页网关请求超时。" });
  assert.deepEqual(current.entries, []);
  assert.ok(gateway.responses.every((response) => response.destroyed));
});
