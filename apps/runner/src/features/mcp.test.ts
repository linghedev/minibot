import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job, JobMcpTool } from "@minibot/protocol";
import type { CallOutcome } from "#connection/calls.ts";
import { changedTools, type FeatureContext, jobTools } from "./features.ts";
import { mcpFeature, toMcpArgs } from "./mcp.ts";

const echo: JobMcpTool = {
  name: "mcp__fake__echo",
  connectionId: "c1",
  description: "原样返回",
  parameters: { type: "object", properties: { text: { type: "string" } } },
  connection: "fake",
  tool: "echo",
};

function context(over: Partial<Job>, reply: (tool: string, args: unknown) => CallOutcome) {
  const sent: [string, unknown][] = [];
  const job: Job = {
    type: "job",
    jobId: "j1",
    sessionId: "s1",
    token: "t",
    bot: { id: "b1", name: "主机", prompt: "" },
    model: { provider: "p", id: "m", contextWindow: 1000 },
    teamMemory: "",
    botMemory: "",
    skills: [],
    mcpTools: [echo],
    attachments: [],
    prompt: "hi",
    ...over,
  };
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    call: async (tool, args) => {
      sent.push([tool, args]);
      return reply(tool, args);
    },
  };
  return { ctx, sent };
}

test("模型填的平铺参数整理成 McpArgs，缺字段时说明原因", () => {
  assert.deepEqual(toMcpArgs({ action: "list", name: "" }), { action: "list" });
  assert.deepEqual(
    toMcpArgs({
      action: "add",
      name: " gh ",
      url: "https://x/mcp",
      headers: { Authorization: "Bearer ${secret:T}" },
      secretHints: { T: "设置页" },
      rename: "",
    }),
    {
      action: "add",
      name: "gh",
      transport: {
        url: "https://x/mcp",
        headers: { Authorization: "Bearer ${secret:T}" },
      },
      secretHints: { T: "设置页" },
    },
  );
  assert.deepEqual(
    toMcpArgs({ action: "add", name: "fs", url: "https://y/mcp", headers: {}, owner: "team" }),
    { action: "add", name: "fs", owner: "team", transport: { url: "https://y/mcp" } },
  );
  assert.deepEqual(toMcpArgs({ action: "update", name: "fs", rename: "fs2" }), {
    action: "update",
    name: "fs",
    rename: "fs2",
  });
  assert.deepEqual(
    toMcpArgs({ action: "request_secret", name: "gh", secret: "T", hint: " 去设置页 " }),
    {
      action: "request_secret",
      name: "gh",
      secret: "T",
      hint: "去设置页",
    },
  );
  assert.deepEqual(toMcpArgs({ action: "disable", name: "gh", owner: "x" }), {
    action: "disable",
    name: "gh",
  });
  const bad: [Record<string, unknown>, RegExp][] = [
    [{ action: "add", name: "x" }, /add 需要 url/],
    [{ action: "add", name: "x", type: "stdio", command: "npx" }, /add 需要 url/],
    [{ action: "add", name: "x", url: "u", headers: { A: 1 } }, /值都要是字符串/],
    [{ action: "update", name: "x", headers: { A: "b" } }, /要写 url/],
    [{ action: "update", name: "x" }, /至少要改/],
    [{ action: "remove" }, /需要 name/],
    [{ action: "request_secret", name: "x" }, /需要 secret/],
    [{ action: "drop", name: "x" }, /action 只能是/],
  ];
  for (const [params, pattern] of bad) assert.throws(() => toMcpArgs(params), pattern);
});

test("连接工具按 job.mcpTools 注册，调用时发 mcp_tool；模型不支持图片时图片写成一行说明", async () => {
  const image = { mime: "image/png", data: "AAAA" };
  const { ctx, sent } = context({}, () => ({ content: "截图", images: [image] }));
  const tool = jobTools(ctx).find((t) => t.name === "mcp__fake__echo")!;
  assert.match(tool.description, /原样返回\n\n（连接 fake 提供的工具 echo，由 server 去调用。）/);
  assert.deepEqual(tool.parameters, echo.parameters);
  assert.equal(
    await tool.execute({ text: "hi" }),
    "截图\n（结果里还有 1 张图片，所选的模型不能看图片，没有带上）",
  );
  assert.deepEqual(sent, [["mcp_tool", { name: "mcp__fake__echo", arguments: { text: "hi" } }]]);

  const sees = context(
    { model: { provider: "p", id: "m", contextWindow: 1, input: ["text", "image"] } },
    () => ({
      content: "截图",
      images: [image],
    }),
  );
  const withImage = jobTools(sees.ctx).find((t) => t.name === "mcp__fake__echo")!;
  assert.deepEqual(await withImage.execute({}), { text: "截图", images: [image] });
});

test("mcp 的结果带回新的工具清单时，下一轮换上；只报一次", async () => {
  const local: JobMcpTool = {
    ...echo,
    name: "mcp__local__echo",
    connectionId: "c2",
    connection: "local",
  };
  const { ctx, sent } = context({ mcpTools: [] }, () => ({ content: "已添加", mcpTools: [local] }));
  assert.equal(changedTools(ctx), undefined);
  const mcp = jobTools(ctx).find((t) => t.name === "mcp")!;
  assert.equal(await mcp.execute({ action: "add", name: "local", url: "http://x" }), "已添加");
  assert.deepEqual(sent[0], [
    "mcp",
    { action: "add", name: "local", transport: { url: "http://x" } },
  ]);
  const next = changedTools(ctx);
  assert.ok(next?.some((t) => t.name === "mcp__local__echo"));
  assert.equal(changedTools(ctx), undefined);
  assert.ok(jobTools(ctx).some((t) => t.name === "mcp__local__echo"));
});

test("按定义大小发现工具，搜索能匹配中文、同名连接与原名，撤权后不再展开", async () => {
  let catalog = Array.from({ length: 80 }, (_, i) => ({
    ...echo,
    connectionId: "c" + i,
    connection: "service" + i,
    name: `mcp__service${i}__lookup`,
    tool: "lookup",
    description: (i === 12 ? "查找会议记录" : "商品搜索") + "x".repeat(500),
  }));
  const { ctx } = context(
    { mcpTools: catalog, model: { id: "m", provider: "p", contextWindow: 32768 } },
    (tool) =>
      tool === "mcp_discover" ? { content: "", mcpTools: catalog } : { content: "已调用" },
  );
  const initial = jobTools(ctx);
  assert.equal(
    initial.some((t) => t.name.startsWith("mcp__")),
    false,
  );
  const search = initial.find((t) => t.name === "tool_search")!;
  await search.execute({ query: "会议" });
  const active = changedTools(ctx)!;
  const chosen = active.find((t) => t.name === "mcp__service12__lookup")!;
  assert.equal(await chosen.execute({}), "已调用");
  await search.execute({ query: "lookup", connection: "service66" });
  assert.ok(changedTools(ctx)?.some((t) => t.name === "mcp__service66__lookup"));
  catalog = catalog.filter((t) => t.connection !== "service12");
  const absent = await search.execute({ query: "会议" });
  assert.match(String(absent), /没有符合/);
  assert.equal(
    changedTools(ctx)?.some((t) => t.name === chosen.name),
    false,
  );
});

test("大清单首轮可直接调用成员点名的工具，不扩大授权，刷新时移除已撤销的项", async () => {
  const hidden = Array.from({ length: 20 }, (_, i) => ({
    ...echo,
    description: "y".repeat(500),
    name: "mcp__fake__other" + i,
    tool: "other" + i,
  }));
  const { ctx } = context(
    {
      mcpTools: [echo, ...hidden],
      model: { id: "m", provider: "p", contextWindow: 32768 },
      initialMcpTools: [echo.name, "mcp__fake__missing"],
    },
    (tool) => (tool === "mcp_discover" ? { content: "", mcpTools: hidden } : { content: "已调用" }),
  );
  const initial = jobTools(ctx);
  assert.deepEqual(
    initial.filter((t) => t.name.startsWith("mcp__")).map((t) => t.name),
    [echo.name],
  );
  assert.equal(
    await initial.find((t) => t.name === echo.name)!.execute({ text: "已调用" }),
    "已调用",
  );
  await initial.find((t) => t.name === "tool_search")!.execute({ query: "echo" });
  assert.ok(!changedTools(ctx)?.some((t) => t.name === echo.name));
});

test("同一连接未知操作串行，只读操作并发", async () => {
  for (const readOnly of [false, true]) {
    const { ctx } = context({ mcpTools: [{ ...echo, readOnly }] }, () => ({ content: "" }));
    let active = 0,
      peak = 0;
    ctx.call = async () => {
      active++;
      peak = Math.max(peak, active);
      await new Promise((resolve) => setImmediate(resolve));
      active--;
      return { content: "已执行" };
    };
    const tool = jobTools(ctx).find((t) => t.name === echo.name)!;
    await Promise.all([tool.execute({}), tool.execute({})]);
    assert.equal(peak, readOnly ? 2 : 1);
  }
});

test("恢复时先加载最近一次搜索命中的工具，不让较早的结果占满模型窗口", () => {
  const catalog = Array.from({ length: 6 }, (_, i) => ({
    ...echo,
    name: "mcp__fake__list" + i,
    description: "z".repeat(5600),
  }));
  const { ctx } = context(
    { mcpTools: catalog, model: { id: "m", provider: "p", contextWindow: 16000 } },
    () => ({ content: "" }),
  );
  ctx.priorEvents = catalog.flatMap((tool) => [
    { kind: "tool_start" as const, name: "tool_search", id: tool.name },
    {
      kind: "tool_end" as const,
      id: tool.name,
      ok: true,
      output: JSON.stringify({ matches: [{ name: tool.name }] }),
    },
  ]);
  const enabled = mcpFeature.tools!(ctx).filter((t) => t.name.startsWith("mcp__"));
  assert.deepEqual(
    enabled.map((tool) => tool.name),
    [catalog.at(-1)?.name],
  );
});

test("多个关键词中的一个单字不单独引入无关工具，仍可按单字搜索", async () => {
  const list = Array.from({ length: 35 }, (_, i) => ({
    ...echo,
    name: "mcp__fake__list" + i,
    tool: "list" + i,
    description: (i === 0 ? "查询火车票" : "开具发票") + "x".repeat(800),
  }));
  const { ctx } = context(
    { mcpTools: list, model: { id: "m", provider: "p", contextWindow: 32768 } },
    () => ({ content: "", mcpTools: list }),
  );
  const search = jobTools(ctx).find((t) => t.name === "tool_search")!;
  const hits = async (query: string) => JSON.parse(String(await search.execute({ query }))).matches;
  assert.equal((await hits("火车 票")).length, 1);
  assert.equal((await hits("票")).length, 3);
});
