/** 网页工具通过任务令牌查询团队设置。直接获取用本机 HTTP 服务，其他响应均为合成数据。 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { createServer } from "node:http";
import { test } from "node:test";
import { WEB_TOOL_PATH } from "@minibot/protocol";
import { webTools } from "./web.ts";

function session(
  history: Parameters<typeof webTools>[0]["history"] = [],
  serverUrl = "https://server.test",
) {
  const entries: { customType: string; data: unknown }[] = [];
  const tools = webTools({
    history,
    serverUrl,
    token: "job-token",
    save: (entry) => entries.push(entry),
  });
  async function execute(name: string, args: Record<string, unknown>, signal?: AbortSignal) {
    const tool = tools.find((item) => item.name === name);
    assert.ok(tool);
    const output = await tool.execute(args, signal);
    if (typeof output === "string") return output;
    assert.match(output.fingerprint ?? "", /^[a-f0-9]{64}$/);
    return output.text;
  }
  return { entries, execute };
}

function responseId(output: string): string {
  const id = /^responseId ([\w-]+)\n/.exec(output)?.[1];
  assert.ok(id);
  return id;
}

test("搜索和来源核查走团队配置，结果按编号在当前会话立即读取和恢复", async (t) => {
  const marker = "缓存末尾的合成标记";
  const calls = t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    assert.equal(url, "https://server.test" + WEB_TOOL_PATH);
    assert.equal(new Headers(options.headers).get("authorization"), "Bearer job-token");
    assert.equal(options.redirect, "error");
    const body = JSON.parse(String(options.body)) as {
      kind: string;
      queries: string[];
      count: number;
    };
    assert.equal(body.kind, "search");
    assert.equal(body.count, 2);
    return Response.json({
      kind: "results",
      results: body.queries.map((title) => [
        { url: "http://host.lan:8000/a?q=1", title, text: "搜索摘录".repeat(100) + marker },
      ]),
    });
  });
  const first = session();
  const summary = await first.execute("web_search", {
    queries: ["第一项", "第二项"],
    numResults: 2,
  });
  assert.match(summary, /查询 1 · 第二项/);
  assert.doesNotMatch(summary, new RegExp(marker));
  assert.equal(first.entries[0]?.customType, "web-search-results");
  const get = { responseId: responseId(summary), queryIndex: 1 };
  assert.match(await first.execute("get_search_content", get), new RegExp(marker));
  assert.match(
    await session(first.entries).execute("get_search_content", { ...get, limit: 3 }),
    /^第二项\n\n下一段从 offset 3/,
  );
  await assert.rejects(session().execute("get_search_content", get), /本次对话没有这条搜索结果/);
  assert.match(await first.execute("source_check", { claim: "来源", numResults: 2 }), /host\.lan/);
  assert.equal(calls.mock.callCount(), 2);
});

test("旧会话记录仍能读取，忽略不属于会话的缓存路径", async () => {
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
    old.execute("get_search_content", { responseId: "r3", urlIndex: 0 }),
    /没有对应的网址编号/,
  );
});

test("抓取前验证整批网址，拒绝内嵌凭证和非网页协议，模型不能自行设置提供方", async (t) => {
  const calls = t.mock.method(globalThis, "fetch", () => assert.fail("参数错误时不应发起请求"));
  const { execute } = session();
  for (const url of [
    "file:///tmp/test",
    "/tmp/test",
    "https://user:password@example.org/",
    "javascript:alert(1)",
    "ftp://host",
    "https://a\\b",
  ]) {
    await assert.rejects(
      execute("fetch_content", { urls: ["https://example.org/", url] }),
      /HTTP 或 HTTPS/,
    );
  }
  for (const args of [
    { query: "资料", proxy: "http://localhost" },
    { query: "资料", provider: "自定义" },
    { query: "资料", numResults: 100 },
    { queries: ["一", "二", "三", "四"] },
  ]) {
    await assert.rejects(execute("web_search", args), /参数无效/);
  }
  assert.equal(calls.mock.callCount(), 0);
});

test("直接获取带参数的内网页和重定向，解析实体并剔除脚本，不将任务令牌转给网页", async (t) => {
  const hits: string[] = [];
  const site = createServer((req, res) => {
    if (req.url === WEB_TOOL_PATH) {
      assert.equal(req.headers.authorization, "Bearer job-token");
      res
        .writeHead(200, { "content-type": "application/json" })
        .end(JSON.stringify({ kind: "direct" }));
      return;
    }
    assert.equal(req.headers.authorization, undefined);
    hits.push(req.url!);
    if (req.url === "/go") res.writeHead(302, { location: "/page?q=blue" }).end();
    else if (req.url === "/binary")
      res.writeHead(200, { "content-type": "application/pdf" }).end("test");
    else if (req.url === "/oversized")
      res.writeHead(200, { "content-type": "text/plain" }).end("a".repeat(4 * 1024 * 1024 + 1));
    else
      res
        .writeHead(200, { "content-type": "text/html; charset=utf-8" })
        .end(
          "<title>本机</title><script>私有脚本</script><style>样式</style><p>A &amp; B</p><div>" +
            "例".repeat(9000) +
            "最后一行</div>",
        );
  });
  site.listen(0, "127.0.0.1");
  await once(site, "listening");
  t.after(() => {
    site.closeAllConnections();
    site.close();
  });
  const address = site.address();
  assert.ok(address && typeof address !== "string");
  const root = `http://127.0.0.1:${address.port}`;
  const { execute, entries } = session([], root);
  const summary = await execute("fetch_content", { url: root + "/go#part" });
  assert.deepEqual(hits, ["/go", "/page?q=blue"]);
  assert.match(summary, /本机\nA & B/);
  assert.doesNotMatch(summary, /私有脚本|样式|最后一行/);
  assert.match(
    await execute("get_search_content", { responseId: responseId(summary), offset: 8000 }),
    /最后一行/,
  );
  await assert.rejects(execute("fetch_content", { url: root + "/binary" }), /只支持/);
  await assert.rejects(execute("fetch_content", { url: root + "/oversized" }), /4 MB/);
  assert.equal(entries.length, 1);
});

test("使用提供方时不再请求原网址，支持 Fake-IP、IPv6 和自定义端口", async (t) => {
  const urls = ["http://[::1]:3001/home", "https://198.18.0.1/p?a=1", "http://internal.lan/"];
  const calls = t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    assert.deepEqual(JSON.parse(String(init.body)), { kind: "fetch", urls });
    return Response.json({
      kind: "results",
      results: urls.map((url) => [{ title: "示例", text: "网页正文", url }]),
    });
  });
  assert.match(
    await session().execute("fetch_content", { urls }),
    /网址 2 · http:\/\/internal.lan\/\n示例\n网页正文/,
  );
  assert.equal(calls.mock.callCount(), 1);
});

test("取消后不保存结果，网络层错误不带原文", async (t) => {
  const { execute, entries } = session();
  const caller = new AbortController();
  t.mock.method(globalThis, "fetch", async (_url: string, init: RequestInit) => {
    if (!caller.signal.aborted) caller.abort();
    init.signal?.throwIfAborted();
    throw new Error("内部错误");
  });
  await assert.rejects(execute("web_search", { query: "查询" }, caller.signal), /已取消/);
  await assert.rejects(execute("web_search", { query: "查询" }), /无法取得网页结果/);
  assert.equal(entries.length, 0);
});

test("旧工具回读网页时不在表情中间分页，下一页从原文的正确位置开始", async () => {
  const old = session([
    {
      customType: "web-search-results",
      data: {
        id: "old",
        type: "fetch",
        urls: [{ url: "https://example.test/", content: "甲😀乙" }],
      },
    },
  ]);
  const args = { responseId: "old", urlIndex: 0, limit: 2 };
  assert.equal(await old.execute("get_search_content", args), "甲😀\n\n下一段从 offset 3 开始。");
  assert.equal(await old.execute("get_search_content", { ...args, offset: 3 }), "乙");
});
