import assert from "node:assert/strict";
import { test } from "node:test";
import type { Part } from "@minibot/protocol/api";
import { runResult } from "./run-result.ts";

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
