/** 提醒从实时事件生成，先等已在途的群名单更新，避免在退出和切换账号之后误发。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, ServerEvent } from "@minibot/protocol/api";
import { accountQueries } from "#lib/account/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { createQueryClient } from "#lib/query-client.ts";
import { contentFor } from "./use-notifications.ts";

const group: Chat = { kind: "group", id: "g", name: "值班", unread: false };
const list = chatQueries.list().queryKey;
const event: Extract<ServerEvent, { type: "message" }> = {
  type: "message",
  message: {
    id: "m",
    chatId: group.id,
    author: { kind: "member", id: "other" },
    createdAt: 1,
    parts: [{ kind: "text", text: "@小李 明天见" }],
    mentions: [{ kind: "member", id: "me", start: 0, end: 3 }],
  },
};

function loggedIn() {
  const client = createQueryClient();
  client.setQueryData(accountQueries.session().queryKey, {
    state: "signedIn",
    member: { id: "me", name: "小李", email: "li@example.com" },
  });
  client.setQueryData(list, [group]);
  return client;
}

const ended: Extract<ServerEvent, { type: "run" }> = {
  type: "run",
  chatId: group.id,
  messageId: "reply",
  botId: "bot",
  run: { id: "first", startedAt: 0, endedAt: 48_000, status: "succeeded", independent: true },
};

test("没有缓存且已有 30 条更新的消息时，仍按任务事件提醒和定位", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  const latest = Array.from({ length: 30 }, (_, i) => ({ ...event.message, id: `m${i}` }));
  const fetch = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ messages: latest, hasMore: true }),
  );
  assert.deepEqual(await contentFor(client, ended, "me"), {
    title: "Bot（值班）",
    body: "已完成 · 48 秒",
    tag: "minibot-run-first",
    chatId: "g",
    focus: { messageId: "reply" },
  });
  assert.equal(fetch.mock.callCount(), 1);
});

test("任务详情取不到时，服务暂时不可用仍提醒，明确拒绝访问或查询期间已退群不提醒", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  let status = 503;
  t.mock.method(globalThis, "fetch", async () => {
    if (status === 200) client.setQueryData(list, [{ ...group, excludedUserIds: ["me"] }]);
    return Response.json({ messages: [] }, { status });
  });
  assert.equal((await contentFor(client, ended, "me"))?.tag, "minibot-run-first");
  status = 403;
  assert.equal(await contentFor(client, ended, "me"), undefined);
  status = 200;
  assert.equal(await contentFor(client, ended, "me"), undefined);
});

test("取到任务详情前切换账号，旧账号的结果不提醒", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  t.mock.method(globalThis, "fetch", async () => {
    client.setQueryData(accountQueries.session().queryKey, {
      state: "signedIn",
      member: { id: "other", name: "小赵", email: "zhao@example.com" },
    });
    const message = {
      ...event.message,
      id: ended.messageId,
      run: ended.run,
      author: { kind: "bot", id: ended.botId },
    };
    return Response.json({ messages: [message], hasMore: false });
  });
  assert.equal(await contentFor(client, ended, "me"), undefined);
});

test("查询详情时已经开始重试，不把新任务内容附在上次结果里", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  const run = { ...ended.run, id: "second" };
  client.setQueryData(chatQueries.messages(group.id).queryKey, {
    pageParams: [undefined],
    pages: [
      {
        hasMore: false,
        messages: [
          {
            id: "reply",
            chatId: group.id,
            createdAt: 1,
            author: { kind: "bot", id: ended.botId },
            parts: [{ kind: "text", text: "新任务结果" }],
            run,
          },
        ],
      },
    ],
  });
  const previous = await contentFor(client, ended, "me");
  const next = await contentFor(client, { ...ended, run }, "me");
  assert.equal(previous?.body, "已完成 · 48 秒");
  assert.equal(next?.body, "已完成 · 48 秒\n新任务结果");
  assert.notEqual(previous?.tag, next?.tag);
  assert.deepEqual(previous?.focus, next?.focus);
});

test("进退群之后立刻点名，等刷新完成后按新名单决定是否提醒", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  const leave = client.fetchQuery({
    queryKey: list,
    staleTime: 0,
    queryFn: async (): Promise<Chat[]> => [{ ...group, excludedUserIds: ["me"] }],
  });
  assert.equal(await contentFor(client, event, "me"), undefined);
  await leave;
  const join = client.fetchQuery({ queryKey: list, staleTime: 0, queryFn: async () => [group] });
  assert.equal((await contentFor(client, event, "me"))?.focus?.messageId, "m");
  await join;
  assert.equal(await contentFor(client, event, "old"), undefined);
});

test("退出后不再查询任务详情，也不弹任务完成的通知", async (t) => {
  const client = loggedIn();
  t.after(() => client.clear());
  client.setQueryData(list, [{ ...group, memberUserIds: [] }]);
  assert.equal(
    await contentFor(
      client,
      {
        type: "run",
        chatId: group.id,
        messageId: "reply",
        botId: "bot",
        run: { id: "r", startedAt: 1, endedAt: 2, status: "succeeded", independent: true },
      },
      "me",
    ),
    undefined,
  );
});
