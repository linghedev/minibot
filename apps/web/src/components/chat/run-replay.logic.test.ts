import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findMentions,
  retryMode,
  sendMessageBodySchema,
  type Message,
  type Part,
} from "@minibot/protocol/api";
import { replaySteps, continuation, excerpt } from "./run-replay.logic.ts";

function reply(parts: Part[]): Message {
  return {
    id: "m",
    chatId: "c",
    createdAt: 1,
    author: { kind: "bot", id: "b" },
    reference: { id: "r", author: { kind: "member", id: "u" }, text: "@助手 核对名单" },
    parts,
    run: { id: "run", startedAt: 1, endedAt: 10, status: "succeeded" },
  };
}

test("保留失败、重试和交付的顺序，继续到失败处只带上已有的结果", () => {
  const steps = replaySteps(
    reply([
      { kind: "text", text: "已找到名单" },
      {
        kind: "tool",
        tool: "read",
        id: "r",
        target: "名单.csv",
        state: "error",
        output: "@其他 无法读取",
      },
      { kind: "retry", mode: "auto", retryAt: 5 },
      { kind: "doc", docId: "d", title: "汇总", summary: "已有 42 人" },
      { kind: "text", text: "已交付" },
    ]),
  );
  assert.deepEqual(
    steps.map((s) => s.title),
    ["收到任务", "中间回复", "读取 名单.csv", "模型自动重试", "交付文档", "最终回复"],
  );
  assert.deepEqual(
    steps.filter((s) => s.failed).map((s) => s.output),
    ["@其他 无法读取"],
  );
  const draft = continuation(steps, 2, "助手");
  assert.match(draft, /核对名单[\s\S]*已找到名单[\s\S]*无法读取/);
  assert.doesNotMatch(draft, /重试|42 人|已交付/);
  assert.deepEqual(
    findMentions(draft, [
      { name: "助手", id: "b" },
      { name: "其他", id: "other" },
    ]),
    ["b"],
  );
});

test("重试后的失败只显示一次，继续之前的步骤不带入后续失败", () => {
  const message = reply([
    { kind: "retry", mode: "manual", reason: "任务失败：连接中断" },
    { kind: "retry", mode: "auto", retryAt: 8 },
    { kind: "notice", text: "任务失败：服务暂时不可用" },
  ]);
  message.run!.status = "failed";
  const steps = replaySteps(message);
  assert.deepEqual(
    steps.map((step) => step.title),
    ["收到任务", "上次执行失败", "手动重试", "模型自动重试", "执行失败"],
  );
  assert.deepEqual(
    steps.filter((step) => step.failed).map((step) => step.output),
    ["任务失败：连接中断", "服务暂时不可用"],
  );
  assert.doesNotMatch(continuation(steps, 2), /服务暂时不可用|模型自动重试/);
});

test("设备文件、凭证、技能草案和外发草稿的内容不进入回放和续做", () => {
  const steps = replaySteps(
    reply([
      ...(["browser", "computer", "office", "read"] as const).map((tool) => ({
        kind: "tool" as const,
        tool,
        id: tool,
        state: "error" as const,
        target: "device/敏感",
        output: "敏感",
      })),
      {
        kind: "tool",
        id: "d",
        tool: "skill",
        state: "ok",
        target: "敏感",
        draft: { id: "d", name: "敏感", memberId: "u" },
        output: "敏感",
      },
      {
        kind: "tool",
        id: "im",
        tool: "im",
        target: "draft",
        output: "敏感",
        state: "ok",
        imDraft: { id: "敏感" },
      },
      {
        kind: "secret",
        connection: "敏感",
        connectionId: "s",
        name: "敏感",
        hint: "敏感",
        state: "filled",
      },
      {
        kind: "tool",
        id: "s",
        tool: "mcp",
        target: "request_secret 敏感",
        state: "ok",
        output: "敏感",
      },
    ]),
  );
  const draft = continuation(steps, steps.length - 1);
  assert.doesNotMatch(JSON.stringify(steps) + draft, /敏感/);
  assert.match(draft, /原卡片核对草稿和发送回执/);
});

test("长记录保留原任务和所选结果，旧消息缺少任务时明确提示", () => {
  const message = reply(
    Array.from({ length: 80 }, (_, i) => ({ kind: "text", text: "结果" + i + "。".repeat(5000) })),
  );
  const draft = continuation(replaySteps(message), 80);
  assert.ok(sendMessageBodySchema.safeParse({ text: draft }).success);
  assert.match(draft, /核对名单[\s\S]*省略[\s\S]*结果79/);
  assert.equal(excerpt("甲𠮷乙", 2), "甲…");
  delete message.reference;
  message.run!.status = "failed";
  message.parts = [{ kind: "notice", text: "任务失败：连接中断" }];
  const steps = replaySteps(message);
  assert.match(steps[0]!.note!, /没有保存/);
  assert.equal(steps.at(-1)?.output, "连接中断");
  assert.equal(steps.at(-1)?.failed, true);
});

test("记录不完整的任务不把旧片段当作最终回复，也不能整条重试", () => {
  const message = reply([{ kind: "text", text: "中途估算" }]);
  message.run!.status = "failed";
  message.run!.resultUnsaved = true;
  assert.equal(retryMode(message, "u"), "review");
  const steps = replaySteps(message);
  assert.deepEqual(
    steps.map((step) => step.title),
    ["收到任务", "中间回复", "回复未完整保存"],
  );
  assert.match(steps.at(-1)!.output!, /操作可能已经生效/);
  message.run!.status = "cancelled";
  assert.equal(retryMode(message, "u"), "review");
  assert.match(replaySteps(message).at(-1)!.title, /已停止.*未完整保存/);
  message.run!.status = "succeeded";
  assert.equal(replaySteps(message)[1]!.title, "中间回复");
});
