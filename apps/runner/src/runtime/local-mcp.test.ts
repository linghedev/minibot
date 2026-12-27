import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { startLocalMcp } from "./local-mcp.ts";

const png =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+j3ioAAAAASUVORK5CYII=";

async function fake(
  t: TestContext,
  handler: string,
  {
    version = "2025-06-18",
    prelude = "",
    list = `reply(message.id, { tools: [tool("inspect")] });`,
  } = {},
) {
  const dir = await mkdtemp(join(tmpdir(), "minibot-local-mcp-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const entry = join(dir, "fake.mjs");
  await writeFile(
    entry,
    String.raw`
    import assert from "node:assert/strict";
    import { createInterface } from "node:readline";
    import { setTimeout as delay } from "node:timers/promises";
    const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\n");
    const reply = (id, result) => send({ id, result });
    const text = (value) => ({ content: [{ type: "text", text: value }] });
    const tool = (name) => ({ name, inputSchema: { type: "object" } });
    let initialized = false;
    ${prelude}
    for await (const line of createInterface({ input: process.stdin })) {
      const message = JSON.parse(line);
      assert.equal(message.jsonrpc, "2.0");
      if (message.method === "initialize") {
        assert.equal(message.params.protocolVersion, "2025-06-18");
        assert.equal(message.params.clientInfo.name, "minibot-test");
        assert.deepEqual(message.params.capabilities, { elicitation: {} });
        reply(message.id, {
          protocolVersion: ${JSON.stringify(version)},
          capabilities: { tools: {} },
          serverInfo: { name: "fixture", version: "1.0.0" },
        });
      } else if (message.method === "notifications/initialized") {
        assert.equal(message.id, undefined);
        initialized = true;
      } else if (message.method === "tools/list") {
        assert.ok(initialized);
        ${list}
      } else {
        assert.ok(initialized);
        ${handler}
      }
    }
  `,
  );
  return {
    command: process.execPath,
    args: [entry],
    cwd: dir,
    env: {},
    clientName: "minibot-test",
    timeoutMs: 5000,
  };
}

async function connect(
  t: TestContext,
  config: Parameters<typeof startLocalMcp>[0],
  signal?: AbortSignal,
) {
  const client = await startLocalMcp(config, signal);
  t.after(() => client.close());
  return client;
}

test("MCP 协商版本、读取分页清单，并按编号匹配拆分和合并的响应", async (t) => {
  const config = await fake(
    t,
    String.raw`
    assert.equal(message.method, "tools/call");
    if (message.params.name === "inspect") {
      first = message.id;
      assert.deepEqual(message.params.arguments, { query: "天气\n今天" });
    } else {
      send({ method: "notifications/message", params: { level: "info", data: "ignored" } });
      reply(message.id, { content: [], structuredContent: { answer: 42 } });
      const line = Buffer.from(JSON.stringify({ jsonrpc: "2.0", id: first, result: { content: [
        { type: "text", text: "第一段" },
        { type: "image", mimeType: "image/png", data: ${JSON.stringify(png)} },
        { type: "text", text: "第二段" },
      ] } }) + "\r\n");
      const split = line.indexOf("第") + 1;
      process.stdout.write(line.subarray(0, split));
      await delay(20);
      process.stdout.write(line.subarray(split));
    }
  `,
    {
      version: "2025-11-25",
      prelude: String.raw`let first; process.stderr.write("有诊断的 MCP 服务\n");`,
      list: `
      if (message.params.cursor === undefined) reply(message.id, { tools: [tool("inspect")], nextCursor: "page-2" });
      else {
        assert.equal(message.params.cursor, "page-2");
        reply(message.id, { tools: [tool("inspect"), tool("stats")] });
      }
    `,
    },
  );
  const client = await connect(t, config);
  assert.deepEqual(client.tools, ["inspect", "stats"]);
  await assert.rejects(client.call("unknown", {}), { message: "本地 MCP 未提供这个工具" });
  const first = client.call("inspect", { query: "天气\n今天" });
  const second = client.call("stats", {});
  assert.deepEqual(await Promise.all([first, second]), [
    { text: "第一段\n第二段", images: [{ mime: "image/png", data: png }] },
    { text: '{"answer":42}' },
  ]);
});

test("MCP 回复 ping、拒绝未知请求，并默认拒绝交互请求", async (t) => {
  const config = await fake(
    t,
    `
    if (message.method === "tools/call") {
      call = message.id;
      send({ id: 1, method: "ping" });
      send({ id: "roots", method: "roots/list" });
      send({ id: "ask", method: "elicitation/create", params: {
        message: "是否继续", requestedSchema: { type: "object", properties: {} },
      } });
    } else if (message.id === 1) {
      assert.deepEqual(message.result, {});
      ping = true;
    } else if (message.id === "roots") {
      assert.equal(message.error.code, -32601);
      roots = true;
    } else {
      assert.equal(message.id, "ask");
      assert.deepEqual(message.result, { action: "decline" });
      assert.ok(ping && roots);
      reply(call, text("已拒绝"));
    }
  `,
    { prelude: `let call, ping, roots;` },
  );
  const client = await connect(t, config);
  assert.deepEqual(await client.call("inspect", {}), { text: "已拒绝" });
});

test("MCP 只将表单交给回调，并原样发送通过校验的 decision", async (t) => {
  const config = await fake(
    t,
    `
    if (message.method === "tools/call") {
      call = message.id;
      const { kind } = message.params.arguments;
      const requestedSchema = { type: "object", properties: {
        decision: { type: "string", enum: ["approve", "deny"] },
      }, required: kind === "bare" ? [] : ["decision"] };
      const mode = kind === "url" ? "url" : kind === "legacy" ? undefined : "form";
      send({ id: "ask-" + call, method: "elicitation/create", params: { mode, message: kind, requestedSchema } });
    } else {
      reply(call, text(JSON.stringify(message.result)));
    }
  `,
    { prelude: `let call;` },
  );
  const received: string[] = [];
  const client = await connect(t, {
    ...config,
    onElicit: async (params, signal) => {
      assert.ok(!signal.aborted);
      const { message } = params as { message: string };
      received.push(message);
      if (message === "bare" || message === "missing") return "accept";
      if (message === "throws") throw new Error("sensitive-callback-error");
      return {
        action: "accept",
        content: { decision: message === "invalid" ? "other" : "approve" },
      };
    },
  });
  for (const kind of ["form", "legacy", "url", "bare", "missing", "invalid", "throws"]) {
    const { text } = await client.call("inspect", { kind });
    const expected =
      kind === "form" || kind === "legacy"
        ? { action: "accept", content: { decision: "approve" } }
        : { action: kind === "bare" ? "accept" : "decline" };
    assert.deepEqual(JSON.parse(text), expected);
  }
  assert.deepEqual(received, ["form", "legacy", "bare", "missing", "invalid", "throws"]);
});

test("MCP 调用取消会通知正在审批的回调，并清理同一连接的并发调用", async (t) => {
  const config = await fake(
    t,
    `
    if (message.params.arguments.prompt) send({ id: "ask", method: "elicitation/create", params: {
      message: "是否继续", requestedSchema: { type: "object", properties: {} },
    } });
  `,
  );
  let notifyApproval: ((signal: AbortSignal) => void) | undefined;
  const approval = new Promise<AbortSignal>((resolve) => {
    notifyApproval = resolve;
  });
  const client = await connect(t, {
    ...config,
    onElicit: (_, signal) => {
      notifyApproval?.(signal);
      return new Promise((resolve) => signal.addEventListener("abort", () => resolve("accept")));
    },
  });
  const controller = new AbortController();
  const first = assert.rejects(client.call("inspect", { prompt: true }, controller.signal), {
    message: "本地 MCP 已取消",
  });
  const signal = await Promise.race([approval, first.then(() => assert.fail("MCP 应先请求审批"))]);
  const second = assert.rejects(client.call("inspect", {}), { message: "本地 MCP 已取消" });
  controller.abort(new Error("sensitive-cancel-reason"));
  await Promise.all([first, second]);
  assert.ok(signal.aborted);
  await client.close();
});

test("MCP 并发关闭等待同一次进程回收", async (t) => {
  const config = await fake(t, "", {
    prelude: `setInterval(() => {}, 1000); process.on("SIGTERM", () => {});`,
  });
  const client = await connect(t, config);
  const pending = assert.rejects(client.call("inspect", {}), { message: "本地 MCP 已关闭" });
  const closing = client.close();
  assert.equal(client.close(), closing);
  await Promise.all([closing, pending]);
  await assert.rejects(client.call("inspect", {}), { message: "本地 MCP 已关闭" });
});

test("MCP 握手 signal 可以关闭已经初始化的连接", async (t) => {
  const config = await fake(t, "");
  const controller = new AbortController();
  const client = await connect(t, config, controller.signal);
  controller.abort();
  await assert.rejects(client.call("inspect", {}), { message: "本地 MCP 已取消" });
});

test("MCP 工具失败和 JSON-RPC 错误只返回本地产生的错误", async (t) => {
  const config = await fake(
    t,
    `
    if (message.params.arguments.mode === "rpc") {
      send({ id: message.id, error: { code: -32000, message: "sensitive-remote-error" } });
    } else if (message.params.arguments.mode === "failed") {
      reply(message.id, { ...text("sensitive-tool-error"), isError: true });
    } else {
      reply(message.id, text("仍可调用"));
    }
  `,
  );
  const client = await connect(t, config);
  await assert.rejects(client.call("inspect", { mode: "rpc" }), {
    message: "本地 MCP 返回 JSON-RPC 错误",
  });
  await assert.rejects(client.call("inspect", { mode: "failed" }), {
    message: "本地 MCP 工具报告调用失败",
  });
  assert.deepEqual(await client.call("inspect", {}), { text: "仍可调用" });
});

test("MCP 拒绝不兼容的协议版本", async (t) => {
  const config = await fake(t, "", { version: "sensitive-unsupported-version" });
  await assert.rejects(startLocalMcp(config), { message: "本地 MCP 使用了不兼容的协议版本" });
});

test("MCP 超时和提前退出关闭连接", async (t) => {
  const hanging = await connect(t, { ...(await fake(t, "")), timeoutMs: 1000 });
  await assert.rejects(hanging.call("inspect", {}), { message: "本地 MCP 请求超时" });
  await assert.rejects(hanging.call("inspect", {}), { message: "本地 MCP 请求超时" });
  const exiting = await connect(
    t,
    await fake(
      t,
      `
    process.stdout.write("sensitive-truncated-frame", () => process.exit(9));
  `,
    ),
  );
  await assert.rejects(exiting.call("inspect", {}), { message: "本地 MCP 提前退出，消息不完整" });
});

test("MCP 在消息没有换行时仍限制输出，并限制待发送的消息", async (t) => {
  const config = await fake(t, `process.stdout.write("unframed".repeat(1000));`);
  const reader = await connect(t, { ...config, maxBytes: 1024 });
  await assert.rejects(reader.call("inspect", {}), { message: "本地进程输出超过字节上限" });
  const writer = await connect(t, { ...config, maxBytes: 1024 });
  await assert.rejects(writer.call("inspect", { data: "请求".repeat(1000) }), {
    message: "本地 MCP 的消息超过字节上限",
  });
});

for (const [label, body, expected] of [
  [
    "错误的 JSON",
    String.raw`process.stdout.write("sensitive-malformed\n");`,
    /无效的 JSON-RPC 消息/,
  ],
  ["错误的 UTF-8", `process.stdout.write(Buffer.from([0xff, 10]));`, /无效的 JSON-RPC 消息/],
  ["不匹配的编号", `reply(message.id + 1, text("sensitive-unmatched"));`, /无法匹配的响应/],
  ["无效的工具结果", `reply(message.id, { content: "sensitive-result" });`, /工具结果格式无效/],
  [
    "无效的图片编码",
    `reply(message.id, { content: [{
    type: "image", data: "not-base64", mimeType: "image/png",
  }] });`,
    /图片编码无效/,
  ],
  [
    "超大的图片",
    `reply(message.id, { content: [{
    type: "image", data: Buffer.alloc(5 * 1024 * 1024 + 1).toString("base64"), mimeType: "image/png",
  }] });`,
    /图片超过大小上限/,
  ],
  [
    "过多的图片",
    `reply(message.id, { content: Array(5).fill({
    type: "image", data: ${JSON.stringify(png)}, mimeType: "image/png",
  }) });`,
    /图片超过数量上限/,
  ],
] as const) {
  test(`MCP 遇到${label}时关闭连接`, async (t) => {
    const client = await connect(t, await fake(t, body));
    await assert.rejects(client.call("inspect", {}), expected);
    await assert.rejects(client.call("inspect", {}), expected);
  });
}
