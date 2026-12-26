import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatSession } from "./session.ts";

test("单聊和群聊按对话恢复草稿、阅读位置和展开记录，换成员不共用", () => {
  const session = createChatSession();
  const chat = session.get("bot");
  chat.draft.change("没写完");
  chat.remember({ anchor: "message-2", offset: -82 });
  chat.expanded.set("step:2:tool", true);
  const group = session.get("group");
  assert.equal(group.draft.snapshot().value, "");
  assert.equal(group.position, undefined);
  assert.equal(group.expanded.size, 0);
  group.draft.change("群聊草稿");
  assert.equal(session.get("bot"), chat);
  assert.equal(session.get("bot").position?.offset, -82);
  assert.equal(chat.draft.snapshot().value, "没写完");
  assert.equal(createChatSession().get("bot").draft.snapshot().value, "");
  chat.draft.change("");
  assert.equal(chat.draft.snapshot().value, "");
  assert.equal(group.draft.snapshot().value, "群聊草稿");
});

test("列表未刷新时保留新对话，删掉或退出时中止上传，别的对话不受影响", () => {
  const session = createChatSession();
  const signals: AbortSignal[] = [];
  const file = new File(["test"], "test.txt");
  for (const id of ["a", "b"]) {
    session.get(id).draft.attach([file], (_file, _progress, signal) => {
      signals.push(signal);
      return new Promise(() => {});
    });
  }
  session.sync([{ id: "a" }]);
  assert.equal(signals[1]!.aborted, false);
  session.sync([{ id: "b" }]);
  assert.equal(signals[0]!.aborted, true);
  assert.equal(session.get("a").draft.snapshot().attached.length, 0);
  assert.equal(signals[1]!.aborted, false);
  session.dispose();
  assert.equal(signals[1]!.aborted, true);
  assert.equal(session.get("b").draft.snapshot().attached.length, 0);
});
