import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, Message, Run, ServerEvent } from "@minibot/protocol/api";
import { applyEvent, type EventCache } from "#lib/live/events.ts";
import { chatQueries } from "./queries.ts";
import {
  applyRead,
  clearUnread,
  makesUnread,
  markUnread,
  readMark,
  shouldMarkRead,
} from "./reads.ts";

function fakeCache(initial: Record<string, unknown>) {
  const data = new Map<string, unknown>(
    Object.entries(initial).map(([k, v]) => [JSON.stringify([k]), v]),
  );
  const cache: EventCache = {
    setQueryData<T>(key: readonly unknown[], update: (old: T | undefined) => T | undefined) {
      const next = update(data.get(JSON.stringify(key)) as T | undefined);
      if (next !== undefined) data.set(JSON.stringify(key), next);
    },
    invalidateQueries() {},
  };
  return { cache, chats: () => data.get(JSON.stringify(chatQueries.list().queryKey)) as Chat[] };
}

const me = { id: "me", name: "我", email: "me@example.com" };
const session = { state: "signedIn", member: me };
const group: Chat = { id: "g", kind: "group", name: "值班", unread: false, readAt: 100 };
const botChat: Chat = { id: "b", kind: "bot", botId: "bot1", unread: false };

const message = (over: Partial<Message>): Message => ({
  id: "m1",
  chatId: "g",
  author: { kind: "member", id: "other" },
  createdAt: 200,
  parts: [{ kind: "text", text: "hi" }],
  ...over,
});
const run = (status: Run["status"]): Run => ({ id: "r", status, startedAt: 1 });

test("未加入和已退出仍更新消息摘要，成员消息、任务结束和过时的已读事件不会点亮未读", () => {
  for (const scope of [{ memberUserIds: ["other"] }, { excludedUserIds: ["me"] }]) {
    const { cache, chats } = fakeCache({ session, chats: [{ ...group, ...scope }] });
    applyEvent(cache, { type: "message", message: message({}) });
    assert.equal(chats()[0]!.preview, "hi");
    assert.equal(chats()[0]!.unread, false);
    applyEvent(cache, {
      type: "run",
      chatId: "g",
      messageId: "m",
      botId: "bot",
      run: run("succeeded"),
    });
    assert.equal(chats()[0]!.unread, false);
    applyRead(cache, { type: "read", chatId: "g", readAt: 250, unread: true });
    assert.equal(chats()[0]!.unread, false);
  }
});

test("加入时已经读到的旧消息即使延迟到达，也不再记为未读", () => {
  const { cache, chats } = fakeCache({ session, chats: [group] });
  markUnread(cache, message({ createdAt: 100 }));
  assert.equal(chats()[0]!.unread, false);
  markUnread(cache, message({ createdAt: 101 }));
  assert.equal(chats()[0]!.unread, true);
});

test("别人发的、Bot 做完的回复、提示、例行任务的指令让对话变成未读；自己发的、执行中的回复不会", () => {
  assert.equal(makesUnread(message({}), "me"), true);
  assert.equal(makesUnread(message({ author: { kind: "member", id: "me" } }), "me"), false);
  assert.equal(makesUnread(message({ author: { kind: "member", id: "me" } }), undefined), true);
  const reply = { author: { kind: "bot", id: "bot1" } } as const;
  assert.equal(makesUnread(message({ ...reply, run: run("running") }), "me"), false);
  assert.equal(makesUnread(message({ ...reply, run: run("lost") }), "me"), false);
  assert.equal(makesUnread(message({ ...reply, run: run("failed") }), "me"), true);
  assert.equal(
    makesUnread(message({ ...reply, parts: [{ kind: "notice", text: "离线" }] }), "me"),
    true,
  );
  const routine = {
    author: { kind: "routine", id: "r1", botId: "bot1", name: "巡检", via: "schedule" },
  } as const;
  assert.equal(makesUnread(message(routine), "me"), true);
});

test("新消息事件：按当前成员判断，只改那一条对话", () => {
  const { cache, chats } = fakeCache({ session, chats: [group, botChat] });
  markUnread(cache, message({ author: { kind: "member", id: "me" } }));
  assert.deepEqual(chats(), [group, botChat]);
  applyEvent(cache, { type: "message", message: message({}) });
  assert.deepEqual(
    chats().map((c) => c.unread),
    [true, false],
  );
  // 列表里没有的对话（还没取到、刚建的）不改。
  markUnread(cache, message({ chatId: "nope" }));
  assert.equal(chats().length, 2);
});

const runEvent = (status: Run["status"]): ServerEvent => ({
  type: "run",
  chatId: "b",
  messageId: "m",
  botId: "bot1",
  run: run(status),
});

test("任务结束的 run 事件把对话标成未读，执行中、失联的不会", () => {
  const { cache, chats } = fakeCache({ session, chats: [group, botChat] });
  applyEvent(cache, runEvent("running"));
  applyEvent(cache, runEvent("lost"));
  assert.equal(chats()[1]!.unread, false);
  applyEvent(cache, runEvent("cancelled"));
  assert.equal(chats()[1]!.unread, true);
});

test("read 事件改 readAt 和 unread，只往后推；本地先消掉", () => {
  const { cache, chats } = fakeCache({ chats: [{ ...group, unread: true }] });
  applyRead(cache, { type: "read", chatId: "g", readAt: 50, unread: false });
  assert.deepEqual(chats()[0], { ...group, unread: true });
  applyEvent(cache, { type: "read", chatId: "g", readAt: 300, unread: false });
  assert.deepEqual(chats()[0], { ...group, readAt: 300, unread: false });
  applyEvent(cache, { type: "read", chatId: "g", readAt: 300, unread: true });
  assert.equal(chats()[0]!.unread, true);
  clearUnread(cache, "g");
  assert.equal(chats()[0]!.unread, false);
});

test("该不该标记已读：未读、在底部、页面可见、这个位置还没标过", () => {
  const base = { unread: true, atBottom: true, visible: true, mark: "m1:done" };
  assert.equal(shouldMarkRead(base), true);
  assert.equal(shouldMarkRead({ ...base, unread: false }), false);
  assert.equal(shouldMarkRead({ ...base, atBottom: false }), false);
  assert.equal(shouldMarkRead({ ...base, visible: false }), false);
  assert.equal(shouldMarkRead({ ...base, mark: undefined }), false);
  assert.equal(shouldMarkRead({ ...base, sent: "m1:done" }), false);
  assert.equal(shouldMarkRead({ ...base, sent: "m1:running" }), true);
  assert.equal(readMark(message({ run: run("running") })), "m1:running");
  assert.equal(readMark(message({ run: run("succeeded") })), "m1:done");
  assert.equal(readMark(message({})), "m1:done");
});

test("重试最后一条或更早的回复，完成后都能重新标记已读", () => {
  const last = message({ id: "last", createdAt: 300 });
  const failed = message({ run: { ...run("failed"), endedAt: 400 } });
  const retried = message({ run: { ...run("succeeded"), id: "retry", endedAt: 500 } });
  assert.notEqual(readMark(failed), readMark(retried));
  assert.notEqual(readMark(last, [failed, last]), readMark(last, [retried, last]));
});
