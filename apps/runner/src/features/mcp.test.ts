import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job, JobMcpTool } from "@minibot/protocol";
import type { CallOutcome } from "#connection/calls.ts";
import { changedTools, type FeatureContext, jobTools } from "./features.ts";
import { toMcpArgs } from "./mcp.ts";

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
