/** 简报工具只在内部普通任务中登记，不在准备阶段读取，也不接受模型指定的对话或账号。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { callSchema, toolVisibility, type Job } from "@minibot/protocol";
import { jobTools, type FeatureContext } from "./features.ts";

const job: Job = {
  type: "job",
  jobId: "j",
  sessionId: "s",
  token: "t",
  bot: { id: "b", name: "小陈", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "今日进展",
};

test("团队简报是无参数的只读工具，调用传递取消信号，独立协作不能使用", async () => {
  const calls: unknown[] = [];
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://server.test",
    call: async (tool, args, signal) => {
      calls.push({ tool, args, signal });
      return { content: "简报" };
    },
  };
  const tool = jobTools(ctx).find((item) => item.name === "team_brief");
  assert.ok(tool);
  assert.equal(toolVisibility(tool.name), "public");
  assert.deepEqual(tool.policy, { execution: "parallel", replay: "safe", visibility: "public" });
  assert.equal(
    jobTools({ ...ctx, job: { ...job, independent: true } }).some((t) => t.name === tool.name),
    false,
  );
  await assert.rejects(tool.execute({ memberId: "other" }), /不需要参数/);
  await assert.rejects(tool.execute({}, AbortSignal.abort()), { name: "AbortError" });
  assert.deepEqual(calls, []);
  const signal = new AbortController().signal;
  assert.equal(await tool.execute({}, signal), "简报");
  assert.deepEqual(calls, [{ tool: "team_brief", args: {}, signal }]);
});

test("协议拒绝给简报指定其他范围", () => {
  const call = { type: "call", jobId: "j", callId: "c", tool: "team_brief", args: {} };
  assert.ok(callSchema.safeParse(call).success);
  assert.ok(!callSchema.safeParse({ ...call, args: { chatId: "other" } }).success);
});
