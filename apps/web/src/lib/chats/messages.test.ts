import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message, ServerEvent } from "@minibot/protocol/api";
import {
  appendDelta,
  flattenMessages,
  insertMessage,
  isRunning,
  mergeDeltas,
  type MessagePages,
  olderCursor,
  replacePart,
  reviseMessage,
  updateMessage,
} from "./messages.ts";

const msg = (id: string, createdAt: number, extra: Partial<Message> = {}): Message => ({
  id,
  chatId: "c",
  author: { kind: "member", id: "u" },
  createdAt,
  parts: [{ kind: "text", text: id }],
  ...extra,
});

const pages = (...lists: Message[][]): MessagePages => ({
  pages: lists.map((messages, i) => ({ messages, hasMore: i < lists.length - 1 })),
  pageParams: lists.map((list, i) => (i === 0 ? undefined : `before-${i}`)),
});

test("原消息不在当前页时也更新引用，撤回不残留文字或附件名", () => {
  const source = msg("a", 1);
  const reply = msg("b", 2, {
    reference: { id: "a", author: source.author, text: "附件「计划」", hasAttachments: true },
  });
  const edited = reviseMessage(pages([reply]), { ...source, revision: "edited" });
  assert.equal(edited.pages[0]?.messages[0]?.reference?.revision, "edited");
  const recalled = reviseMessage(edited, {
    ...source,
    revision: "recalled",
    parts: [{ kind: "notice", text: "消息已撤回" }],
  });
  assert.deepEqual(flattenMessages(recalled), [
    {
      ...reply,
      reference: { id: "a", author: source.author, revision: "recalled", text: "消息已撤回" },
    },
  ]);
});

test("flattenMessages：最新一页在后，排成从早到晚，重复的只留一份", () => {
  const data = pages([msg("c", 3), msg("d", 4)], [msg("a", 1), msg("b", 2), msg("c", 3)]);
  assert.deepEqual(
    flattenMessages(data).map((m) => m.id),
    ["a", "b", "c", "d"],
  );
  assert.deepEqual(flattenMessages(undefined), []);
});

test("olderCursor：还有更早的时是这一页最早一条的 id", () => {
  assert.equal(olderCursor({ messages: [msg("a", 1), msg("b", 2)], hasMore: true }), "a");
  assert.equal(olderCursor({ messages: [msg("a", 1)], hasMore: false }), undefined);
});

test("insertMessage：加在最新一页，按时间插入，已有的不改", () => {
  const data = pages([msg("b", 2), msg("d", 4)], [msg("a", 1)]);
  const next = insertMessage(data, msg("c", 3));
  assert.deepEqual(
    flattenMessages(next).map((m) => m.id),
    ["a", "b", "c", "d"],
  );
  // 没动的那一页还是原来的对象。
  assert.equal(next.pages[1], data.pages[1]);
  const again = insertMessage(next, msg("c", 3, { parts: [] }));
  assert.equal(again, next);
});

test("insertMessage：空的对话也能加", () => {
  const next = insertMessage(
    { pages: [{ messages: [], hasMore: false }], pageParams: [undefined] },
    msg("a", 1),
  );
  assert.deepEqual(
    flattenMessages(next).map((m) => m.id),
    ["a"],
  );
});

test("updateMessage：只换掉那一条，找不到返回 undefined", () => {
  const data = pages([msg("b", 2)], [msg("a", 1)]);
  const next = updateMessage(data, "a", (m) => ({ ...m, parts: [] }))!;
  assert.deepEqual(next.pages[1]!.messages[0]!.parts, []);
  assert.equal(next.pages[0], data.pages[0]);
  assert.equal(
    updateMessage(data, "a", (m) => m),
    data,
  );
  assert.equal(
    updateMessage(data, "x", (m) => m),
    undefined,
  );
});

test("appendDelta：追加到最后一段，正好是下一段时先建一段文字", () => {
  assert.deepEqual(appendDelta([], 0, "好"), { kind: "ok", parts: [{ kind: "text", text: "好" }] });
  assert.deepEqual(appendDelta([{ kind: "text", text: "你" }], 0, "好"), {
    kind: "ok",
    parts: [{ kind: "text", text: "你好" }],
  });
});

test("appendDelta：针对更早一段的增量忽略，跳段或段不是文字时要重新取", () => {
  const parts = [
    { kind: "text", text: "完整的段落" },
    { kind: "tool", id: "t", tool: "bash", target: "ls", state: "running" },
  ] as const;
  assert.deepEqual(appendDelta(parts, 0, "又来"), { kind: "skip" });
  assert.deepEqual(appendDelta(parts, 1, "x"), { kind: "stale" });
  assert.deepEqual(appendDelta(parts, 3, "x"), { kind: "stale" });
  assert.deepEqual(appendDelta(parts, 2, "x").kind, "ok");
});

test("replacePart：已有的整段换掉，下一段加在最后，跳段要重新取", () => {
  const done = {
    kind: "tool",
    id: "t",
    tool: "bash",
    target: "ls",
    state: "ok",
    output: "a",
  } as const;
  assert.deepEqual(replacePart([{ kind: "text", text: "半" }], 0, { kind: "text", text: "全" }), {
    kind: "ok",
    parts: [{ kind: "text", text: "全" }],
  });
  assert.deepEqual(replacePart([], 0, done), { kind: "ok", parts: [done] });
  assert.deepEqual(replacePart([], 1, done), { kind: "stale" });
});

test("自动重试撤回半段文字，下一次输出复用原下标", () => {
  const empty = { kind: "text", text: "" } as const;
  assert.deepEqual(replacePart([{ kind: "text", text: "半段" }], 0, empty), {
    kind: "ok",
    parts: [],
  });
  assert.deepEqual(replacePart([], 0, empty), { kind: "skip" });
});

const d = (messageId: string, index: number, text: string) =>
  ({ type: "part.delta", chatId: "c", messageId, index, text }) satisfies ServerEvent;

test("mergeDeltas：同一条消息同一段连续的增量合成一条，顺序不变", () => {
  assert.deepEqual(
    mergeDeltas([d("m", 0, "a"), d("m", 0, "b"), d("n", 0, "x"), d("m", 0, "c"), d("m", 1, "d")]),
    [d("m", 0, "ab"), d("n", 0, "x"), d("m", 0, "c"), d("m", 1, "d")],
  );
});

test("isRunning：只算 Bot 的回复里执行中的任务", () => {
  const run = { id: "r", status: "running", startedAt: 1 } as const;
  const reply = msg("m", 1, { author: { kind: "bot", id: "b" }, run });
  assert.equal(isRunning(reply), true);
  assert.equal(isRunning(reply, "b"), true);
  assert.equal(isRunning(reply, "other"), false);
  assert.equal(isRunning({ ...reply, run: { ...run, status: "succeeded" } }), false);
});
