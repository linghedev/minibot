import assert from "node:assert/strict";
import { test } from "node:test";
import { presentMessage } from "./messages.presenter.ts";
import type { MessageRow } from "./messages.repository.ts";

const at = new Date("2026-12-19T08:00:00Z");
const row: MessageRow = {
  id: "m1",
  channelId: "c1",
  clientMessageId: null,
  authorKind: "bot",
  authorId: "b1",
  routineId: null,
  routineName: null,
  routineVia: null,
  fireId: null,
  parts: [{ kind: "notice", text: "还没有安排机器" }],
  runId: null,
  reference: null,
  source: null,
  createdAt: at,
};

test("空着的列不写进结果，时间转成毫秒", () => {
  assert.deepEqual(presentMessage(row), {
    id: "m1",
    chatId: "c1",
    author: { kind: "bot", id: "b1" },
    createdAt: at.getTime(),
    parts: [{ kind: "notice", text: "还没有安排机器" }],
  });
});

test("例行任务的消息：作者带着所属的 Bot、名称和触发方式，触发标记写进结果", () => {
  const message = presentMessage({
    ...row,
    authorKind: "routine",
    routineId: "r1",
    routineName: "每日巡检",
    routineVia: "schedule",
    fireId: "f1",
  });
  assert.deepEqual(message.author, {
    kind: "routine",
    id: "r1",
    botId: "b1",
    name: "每日巡检",
    via: "schedule",
  });
  assert.equal(message.fireId, "f1");
});

test("内存里的回复盖过行里的；任务和附件照给的写，空的附件不写", () => {
  const run = { id: "r1", status: "running" as const, startedAt: at.getTime() };
  const parts = [{ kind: "text" as const, text: "在看" }];
  const message = presentMessage(row, { parts, run, attachments: [] });
  assert.deepEqual([message.parts, message.run, "attachments" in message], [parts, run, false]);
});
