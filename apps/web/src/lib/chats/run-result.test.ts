import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, Part } from "@minibot/protocol/api";
import { replyIssue, runResult } from "./run-result.ts";

const error: Part = { kind: "tool", id: "1", tool: "bash", state: "error", target: "cat a.txt" };
const secret: Part = {
  kind: "secret",
  connectionId: "1",
  connection: "notes",
  name: "TOKEN",
  state: "waiting",
};
const notice: Part = { kind: "notice", text: "任务失败：机器断开" };
const output: Part = {
  kind: "deliverable",
  deliverableId: "d",
  toolCallId: "t",
  file: { id: "f", name: "计划.md", size: 12, mime: "text/markdown" },
};

test("失败行直接显示原因，详情保留原始错误，额度耗尽与繁忙分开", () => {
  const reply: Message = {
    id: "m",
    chatId: "c",
    createdAt: 1,
    author: { kind: "bot", id: "b" },
    parts: [{ kind: "notice", text: "机器离线，未执行。最后在线：昨天。" }],
  };
  assert.equal(replyIssue(reply)?.title, "机器离线，未执行");
  reply.run = { id: "r", status: "failed", startedAt: 1 };
  for (const [raw, title] of [
    ["429 Too Many Requests", "模型服务繁忙"],
    ["429 insufficient_quota", "模型额度已用尽"],
    ["ETIMEDOUT", "请求超时"],
    ["磁盘满了。剩余 0 字节。", "磁盘满了"],
  ] as const) {
    reply.parts = [{ kind: "notice", text: "任务失败：" + raw }];
    assert.deepEqual(replyIssue(reply), { kind: "failed", title, detail: raw });
  }
  assert.equal(replyIssue({ ...reply, parts: [output, notice] })?.title, "部分完成 · 机器断开");
  assert.equal(replyIssue({ ...reply, author: { kind: "member", id: "u" } }), undefined);
  assert.equal(replyIssue({ ...reply, run: { ...reply.run, status: "succeeded" } }), undefined);
});

test("中间工具出错不改变成功结果，也不根据回复措辞推断状态", () => {
  assert.equal(
    runResult("succeeded", [error, { kind: "text", text: "失败后重新完成了。" }]).kind,
    "succeeded",
  );
  assert.equal(runResult("succeeded", [error, output]).kind, "succeeded");
  assert.equal(runResult("failed", [{ kind: "text", text: "我做好了。" }, notice]).kind, "failed");
});

test("有待填凭证才提示等待回复，填完或作废立即更新，不能覆盖其他状态", () => {
  assert.equal(runResult("succeeded", [secret]).kind, "waiting");
  for (const state of ["void", "filled"] as const) {
    assert.equal(runResult("succeeded", [{ ...secret, state }]).kind, "succeeded");
  }
  for (const status of ["failed", "running", "lost", "cancelled"] as const)
    assert.equal(runResult(status, [secret]).kind, status);
});

test("失败时保留原始原因，有已交付文件才显示部分完成", () => {
  assert.deepEqual(runResult("failed", [error, notice]), { kind: "failed", detail: "机器断开" });
  assert.deepEqual(runResult("failed", [output, error, notice]), {
    kind: "partial",
    detail: "执行失败前已交付 1 个文件。\n机器断开",
  });
  assert.equal(
    runResult("failed", [{ kind: "notice", text: "任务失败。" }]).detail,
    "没有收到具体的失败原因。",
  );
  assert.equal(runResult("cancelled", [output]).kind, "cancelled");
});

test("明确报告部分完成时不依赖成果计数，提示尚未到达时也不报失败", () => {
  const reply: Message = {
    id: "m",
    chatId: "c",
    createdAt: 1,
    author: { kind: "bot", id: "b" },
    run: { id: "r", status: "partial", startedAt: 1 },
    parts: [{ kind: "text", text: "已得出第一点" }],
  };
  assert.equal(replyIssue(reply)?.title, "部分完成 · 回答未完成");
  const detail = "回答达到输出上限。还需要继续。";
  reply.parts.push({ kind: "notice", text: detail });
  assert.deepEqual(replyIssue(reply), {
    kind: "partial",
    title: "部分完成 · 回答达到输出上限",
    detail,
  });
  assert.deepEqual(runResult("partial", reply.parts), { kind: "partial", detail });
});
