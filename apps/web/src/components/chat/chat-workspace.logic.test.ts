/** 对话的首次加载、补历史和流式更新共用交付判断。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@minibot/protocol/api";
import { observeDelivery } from "./chat-workspace.logic.ts";

function reply(id: string, memberId?: string, preview = true): Message {
  return {
    id,
    chatId: "chat",
    author: { kind: "bot", id: "bot" },
    createdAt: 1,
    parts: memberId
      ? [{ kind: "app", appId: "a", memberId, ...(preview && { autoPreview: true }) }]
      : [],
  };
}

test("历史记录、翻页、正式发布和群内其他成员的草稿都不会自动打开", () => {
  const tail = reply("recent");
  const old = reply("old", "me");
  const first = observeDelivery([tail], "me", true);
  assert.equal(observeDelivery([old], "me", true).pending, undefined);
  assert.equal(observeDelivery([old, tail], "me", true, first).pending, undefined);
  assert.equal(
    observeDelivery([tail, reply("new", "other")], "me", true, first).pending,
    undefined,
  );
  assert.equal(
    observeDelivery([tail, reply("new", "me", false)], "me", true, first).pending,
    undefined,
  );
  assert.equal(observeDelivery([reply("else", "me")], "me", true, first).pending, undefined);
});

test("新回复和流式追加的本人草稿允许自动打开一次，窄屏收到后放宽窗口也不补开", () => {
  const tail = reply("one");
  const second = reply("two", "me");
  const initial = observeDelivery([tail], "me", true);
  const next = observeDelivery([tail, second], "me", true, initial);
  assert.deepEqual(next.pending, { source: "two", id: "a" });
  const stream = observeDelivery([tail, reply("two")], "me", true, initial);
  assert.deepEqual(observeDelivery([tail, second], "me", true, stream), next);
  assert.equal(
    observeDelivery([tail, second, reply("three")], "me", true, next).pending,
    next.pending,
  );
  const consumed = { ...next, pending: undefined };
  assert.equal(observeDelivery([tail, second], "me", true, consumed), consumed);
  const narrow = observeDelivery([tail, second], "me", false, initial);
  assert.equal(narrow.pending, undefined);
  assert.equal(observeDelivery([tail, second], "me", true, narrow).pending, undefined);
  assert.equal(observeDelivery([tail, second], "me", false, next).pending, undefined);
});
