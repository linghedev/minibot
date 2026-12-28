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

function memoryStorage() {
  const values = new Map<string, string>();
  return {
    getItem: (key: string) => values.get(key) ?? null,
    setItem: (key: string, value: string) => values.set(key, value),
    removeItem: (key: string) => values.delete(key),
  };
}

test("刷新按成员和对话恢复原文，清空或删除对话只移除对应草稿", () => {
  const storage = memoryStorage();
  const session = createChatSession("a", storage);
  session.get("bot").draft.change("  周报\n下周计划 ");
  session.get("group").draft.change("群消息");
  session.dispose();
  const other = createChatSession("b", storage);
  assert.equal(other.get("bot").draft.snapshot().value, "");
  other.get("bot").draft.change("另一位成员");
  const reload = createChatSession("a", storage);
  assert.equal(reload.get("bot").draft.snapshot().value, "  周报\n下周计划 ");
  reload.get("bot").draft.change("");
  reload.sync([{ id: "group" }]);
  assert.equal(reload.get("group").draft.snapshot().value, "群消息");
  reload.sync([]);
  const next = createChatSession("a", storage);
  assert.equal(next.get("bot").draft.snapshot().value, "");
  assert.equal(next.get("group").draft.snapshot().value, "");
  assert.equal(createChatSession("b", storage).get("bot").draft.snapshot().value, "另一位成员");
});

test("临时指令、发送失败和发送期间继续输入都不会丢失未发送正文", async () => {
  const storage = memoryStorage();
  const open = () => createChatSession("a", storage).get("bot").draft;
  const draft = open();
  draft.change("原文");
  draft.prepare("快捷提问", "临时指令");
  assert.equal(open().snapshot().value, "原文");
  await draft.send(() => {});
  await draft.send(() => Promise.reject(new Error("未发送")));
  assert.equal(open().snapshot().value, "原文");
  const sending = draft.send(async () => {});
  draft.change("又写了一条");
  await sending;
  assert.equal(open().snapshot().value, "又写了一条");
  await draft.send(() => {});
  assert.equal(open().snapshot().value, "");
});
