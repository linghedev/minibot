/** 使用真实的请求缓存复现进退群、读取历史时新消息到达和切换账号的先后顺序。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import type { Chat, Message } from "@minibot/protocol/api";
import { QueryObserver } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { flattenMessages } from "#lib/chats/messages.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { createQueryClient } from "#lib/query-client.ts";
import { eventSink } from "./live.ts";

const list = chatQueries.list().queryKey;
const history = chatQueries.messages("group").queryKey;
const session = accountQueries.session().queryKey;
const group: Chat = { kind: "group", name: "市集", id: "group", unread: false };
const login = (id: string) =>
  ({ state: "signedIn", member: { id, name: id, email: `${id}@example.org` } }) as const;
const empty = { pages: [{ messages: [], hasMore: false }], pageParams: [undefined] };
const message: Message = {
  chatId: "group",
  id: "request",
  author: { kind: "member", id: "other" },
  createdAt: 100,
  parts: [{ kind: "text", text: "周六几点集合？" }],
};

test("重取历史时收到多条实时消息，旧快照不抹掉新消息，也不重新标为未读", async (t) => {
  const client = createQueryClient();
  client.setQueryData(session, login("me"));
  client.setQueryData(list, [group]);
  client.setQueryData(history, empty);
  const sink = eventSink(client, "me");
  t.after(() => {
    sink.stop();
    client.clear();
  });
  const reload = client.fetchQuery({ queryKey: history, staleTime: 0, queryFn: async () => empty });
  sink.receive({ type: "message", message });
  sink.receive({
    type: "part",
    chatId: "group",
    messageId: message.id,
    index: 1,
    part: { kind: "notice", text: "接话失败" },
  });
  sink.receive({ type: "message", message: { ...message, id: "answer", createdAt: 101 } });
  assert.equal(client.getQueryData(list)?.[0]?.unread, true);
  sink.receive({ type: "read", chatId: "group", readAt: 101, unread: false });
  await reload;
  await setImmediate();
  const messages = flattenMessages(client.getQueryData(history));
  assert.deepEqual(
    messages.map((m) => m.id),
    ["request", "answer"],
  );
  assert.equal(messages[0]?.parts[1]?.kind, "notice");
  assert.equal(client.getQueryData(list)?.[0]?.unread, false);
});

test("首次拉取期间握手成功并收到成员变化，只补拉一次最新的名单", async (t) => {
  const client = createQueryClient();
  client.setQueryData(session, login("me"));
  const sink = eventSink(client, "me");
  let count = 0;
  const observer = new QueryObserver(client, {
    queryKey: list,
    queryFn: async (): Promise<Chat[]> =>
      ++count === 1 ? [group] : [{ ...group, excludedUserIds: ["me"] }],
  });
  const unsubscribe = observer.subscribe(() => {});
  t.after(() => {
    unsubscribe();
    sink.stop();
    client.clear();
  });
  sink.connected();
  sink.receive({ type: "changed", resource: "chats" });
  sink.receive({ type: "message", message });
  await setImmediate();
  assert.equal(count, 2);
  assert.deepEqual(client.getQueryData(list), [{ ...group, excludedUserIds: ["me"] }]);
});

test("换账号清掉旧的已读和消息，旧连接不能再给新账号记未读", (t) => {
  const client = createQueryClient();
  client.setQueryData(session, login("me"));
  client.setQueryData(list, [group]);
  client.setQueryData(history, empty);
  const sink = eventSink(client, "me");
  t.after(() => {
    sink.stop();
    client.clear();
  });
  client.setQueryData(session, login("me"));
  assert.deepEqual(client.getQueryData(list), [group]);
  client.setQueryData(session, login("next"));
  assert.equal(client.getQueryData(list), undefined);
  assert.equal(client.getQueryData(history), undefined);
  client.setQueryData(list, [group]);
  sink.receive({ type: "message", message });
  assert.deepEqual(client.getQueryData(list), [group]);
});
