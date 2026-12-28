/** 通过真实工具登记表和协议检查业务读取、取消信号和监控参数的往返。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRunnerMessage, toolVisibility, type Job } from "@minibot/protocol";
import { jobTools } from "./features.ts";
import { routineTool } from "./routine.ts";

const source = { kind: "github_checks", owner: "org", repo: "demo", number: 7 };
const watch = { source, condition: { kind: "equals", field: "conclusion", value: "failure" } };
const job: Job = {
  type: "job",
  jobId: "j",
  sessionId: "s",
  token: "t",
  bot: { id: "b", name: "助手", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "读一下 PR",
};

test("source_read 只转发已校验的资源编号与停止信号，共享步骤不展示读到的内容", async () => {
  const controller = new AbortController();
  let calls = 0;
  const tools = jobTools({
    job,
    serverUrl: "http://localhost",
    call: async (tool, args, signal) => {
      calls++;
      assert.equal(tool, "source_read");
      assert.deepEqual(args, { source });
      assert.equal(signal, controller.signal);
      assert.ok(
        parseRunnerMessage(JSON.stringify({ type: "call", jobId: "j", callId: "c", tool, args })),
      );
      return { content: "检查中" };
    },
  });
  const tool = tools.find((item) => item.name === "source_read")!;
  assert.equal(toolVisibility(tool.name), "summary");
  assert.equal(toolVisibility("pi__source_read"), "summary");
  assert.equal(tool.policy?.replay, "safe");
  assert.equal(await tool.execute({ source }, controller.signal), "检查中");
  await assert.rejects(tool.execute({ source, secret: "private" }), /不要填写链接或凭证/);
  await assert.rejects(tool.execute({ source: { ...source, repo: "../other" } }), /资源编号/);
  assert.equal(calls, 1);
});

test("routine 创建、修改和移除监控，错误条件不能意外变成无条件任务", async () => {
  const sent: unknown[] = [];
  const tool = routineTool(async (args) => {
    assert.ok(
      parseRunnerMessage(
        JSON.stringify({ type: "call", jobId: "j", callId: "c", tool: "routine", args }),
      ),
    );
    sent.push(args);
    return "完成";
  });
  const create = { action: "create", name: "看 CI", instruction: "报告失败", watch };
  const update = { action: "update", id: "r" };
  await tool.execute({ ...create, cron: "*/10 * * * *" });
  await tool.execute({ ...update, watch });
  await tool.execute({ ...update, watch: null });
  assert.deepEqual(sent, [
    { ...create, schedule: { cron: "*/10 * * * *" }, webhook: false },
    { ...update, watch },
    { ...update, watch: null },
  ]);
  await assert.rejects(tool.execute({ ...create, webhook: true }), /cron/);
  await assert.rejects(tool.execute({ ...create, at: "2027-01-04T09:00" }), /cron/);
  await assert.rejects(tool.execute({ ...create, cron: "* * * * *", watch: null }), /只有 update/);
  await assert.rejects(tool.execute({ ...update, watch, removeSchedule: true }), /cron/);
  await assert.rejects(
    tool.execute({ ...update, watch: { ...watch, source: { ...source, token: "value" } } }),
    /检查条件/,
  );
  assert.equal(sent.length, 3);
});
