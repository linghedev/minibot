/** 校验成员任务与独立任务可见的协作工具，调用编号由 Runner 注入。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRunnerMessage, type Job } from "@minibot/protocol";
import { delegateFeature } from "./delegate.ts";
import type { FeatureContext } from "./features.ts";

function tools(overrides: Partial<Job> = {}) {
  const calls: unknown[] = [];
  const ctx: FeatureContext = {
    serverUrl: "http://127.0.0.1:1",
    job: {
      type: "job",
      jobId: "job",
      sessionId: "chat",
      token: "test",
      bot: { id: "editor", name: "编辑", prompt: "" },
      model: { provider: "faux", id: "test", contextWindow: 1000 },
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "",
      teammates: [{ id: "review", name: "校对" }],
      ...overrides,
    },
    async call(tool, args) {
      const message = { type: "call", jobId: "job", tool, args, callId: "call" };
      assert.deepEqual(parseRunnerMessage(JSON.stringify(message)), message);
      calls.push({ tool, args });
      return { content: "已经收到" };
    },
  };
  return { available: delegateFeature.tools!(ctx), calls };
}

const names = (overrides: Partial<Job>) => tools(overrides).available.map((tool) => tool.name);

test("只有群内成员发起的任务可异步联系，独立任务拒绝再次分派", () => {
  assert.deepEqual(names({}), ["delegate_task"]);
  assert.deepEqual(names({ groupCollaboration: true }), ["delegate_task", "message_bot"]);
  assert.deepEqual(names({ groupCollaboration: true, teammates: [] }), []);
  assert.deepEqual(names({ groupCollaboration: true, independent: true }), []);
});

test("公开消息核对名单、正文和回报意愿，只转交此次调用的实际编号", async () => {
  const { available, calls } = tools({ groupCollaboration: true });
  const message = available.find((tool) => tool.name === "message_bot")!;
  assert.deepEqual(message.policy, { execution: "parallel", replay: "safe", visibility: "public" });
  const params = { bot: "校对", text: " 核对数字 ", reportBack: false };
  for (const bad of [
    { bot: "编辑" },
    { bot: "作者" },
    { text: "" },
    { text: "字".repeat(4001) },
    { reportBack: "否" },
  ])
    await assert.rejects(message.execute({ ...params, ...bad }, undefined, "operation"));
  await assert.rejects(message.execute(params));
  assert.equal(
    await message.execute(
      { ...params, toolCallId: "假编号", sender: "假署名" },
      undefined,
      "operation",
    ),
    "已经收到",
  );
  assert.deepEqual(calls, [
    {
      tool: "message_bot",
      args: { toolCallId: "operation", botId: "review", text: "核对数字", reportBack: false },
    },
  ]);
});
