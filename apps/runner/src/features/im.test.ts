/** 验证模型只见三种动作，草稿只用工作环境当前工具步骤的编号。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { parseRunnerMessage, type Job } from "@minibot/protocol";
import { imFeature } from "./im.ts";
import type { FeatureContext } from "./features.ts";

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
  mcpTools: [],
  attachments: [],
  prompt: "拟好后让我确认",
};

test("只对有主动发送权限的任务开放，模型不能指定步骤、改收件地址或自行确认", async () => {
  const seen: unknown[] = [];
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    async call(tool, args) {
      assert.equal(tool, "im");
      const packet = { type: "call", jobId: job.jobId, callId: randomUUID(), tool, args };
      assert.ok(parseRunnerMessage(JSON.stringify(packet)));
      seen.push(args);
      return { content: "已处理" };
    },
  };
  assert.deepEqual(imFeature.tools!(ctx), []);
  const tool = imFeature.tools!({ ...ctx, job: { ...job, im: true } })[0]!;
  const target = randomUUID();
  const draft = { action: "draft", target, text: "本周五见" };
  const send = { action: "send", target, text: "开始报名", fileId: randomUUID() };
  await tool.execute({ action: "list" });
  await tool.execute({ ...draft, toolCallId: "伪造" }, undefined, "step");
  await tool.execute(send);
  for (const bad of [
    { ...draft, fileId: send.fileId },
    { ...draft, action: "confirm" },
    { ...draft, target: "外部账号" },
    { ...draft, peer: "外部地址" },
    { ...draft, text: "  " },
    { ...draft, text: "x".repeat(1901) },
    { ...draft, text: "a\0b" },
  ])
    await assert.rejects(tool.execute(bad, undefined, "step"), /draft/);
  await assert.rejects(tool.execute(draft), /draft/);
  assert.deepEqual(seen, [{ action: "list" }, { ...draft, toolCallId: "step" }, send]);
});
