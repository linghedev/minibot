import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Chat, Machine, Message, ServerEvent } from "@minibot/protocol/api";
import {
  applyEvent,
  chatOfEvent,
  type EventCache,
  parseEvent,
  refreshAfterConnect,
} from "./events.ts";
import { announcementQueries } from "#lib/announcements/queries.ts";
import { oncallQueries } from "#lib/oncall/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { deviceQueries } from "#lib/devices/queries.ts";
import { fileQueries } from "#lib/files/queries.ts";
import { retroQueries } from "#lib/retros/queries.ts";
import { standupQueries } from "#lib/standups/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import { sprintQueries } from "#lib/sprints/queries.ts";
import { kanbanTodoQueries } from "#lib/kanbanTodos/queries.ts";
import { routineQueries } from "#lib/routines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { knowledgeQueries } from "#lib/knowledge/queries.ts";
import { bookmarkQueries } from "#lib/bookmarks/queries.ts";
import { goalQueries } from "#lib/goals/queries.ts";
import { tableQueries } from "#lib/tables/queries.ts";
import { bugQueries } from "#lib/bugs/queries.ts";
import { incidentQueries } from "#lib/incidents/queries.ts";
import { milestoneQueries } from "#lib/milestones/queries.ts";
import { requestList } from "#lib/requests/queries.ts";
import { snippetQueries } from "#lib/snippets/queries.ts";
import { nudgeQueries } from "#lib/nudges/queries.ts";
import { agendaQueries } from "#lib/agendas/queries.ts";
import { timeLogQueries } from "#lib/time-logs/queries.ts";
import { cannedRepliesQuery } from "#lib/canned-replies/queries.ts";
import { todoQueries } from "#lib/todos/queries.ts";
import { teamMemoryQueries } from "#lib/team-memory/queries.ts";
import { flattenMessages, type MessagePages } from "#lib/chats/messages.ts";

/** 假的缓存：数据放在 Map 里，记下被作废的键。 */
function fakeCache(initial: Record<string, unknown> = {}) {
  const data = new Map<string, unknown>(Object.entries(initial));
  const invalidated: string[] = [];
  const kept: string[] = [];
  const predicates: ((query: { state: { dataUpdatedAt: number } }) => boolean)[] = [];
  const cache: EventCache = {
    setQueryData<T>(key: readonly unknown[], update: (old: T | undefined) => T | undefined) {
      const next = update(data.get(JSON.stringify(key)) as T | undefined);
      if (next !== undefined) data.set(JSON.stringify(key), next);
    },
    invalidateQueries(filters, options) {
      const key = filters.queryKey && JSON.stringify(filters.queryKey);
      if (key) invalidated.push(key);
      if (filters.queryKey && options?.cancelRefetch === false)
        kept.push(JSON.stringify(filters.queryKey));
      if (filters.predicate) predicates.push(filters.predicate);
    },
  };
  return {
    cache,
    invalidated,
    kept,
    predicates,
    get: <T>(key: readonly unknown[]) => data.get(JSON.stringify(key)) as T | undefined,
  };
}

const k = (key: readonly unknown[]) => JSON.stringify(key);

const machine = (id: string, online: boolean): Machine => ({
  id,
  name: id,
  online,
  isHost: id === "host",
  os: "Ubuntu 24.04",
  arch: "x64",
  runnerVersion: "0.1.0",
  lastSeenAt: 1,
  running: 0,
});

const bot = (id: string, running: boolean): Bot => ({
  id,
  name: id,
  machineId: "host",
  prompt: "",
  thinking: "off",
  chatId: `c-${id}`,
  memory: "",
  running,
});

test("machine：改这台机器的在线状态和最后在线时间，别的机器不动", () => {
  const c = fakeCache({
    [k(machineQueries.list().queryKey)]: [machine("host", true), machine("fs", true)],
  });
  applyEvent(c.cache, { type: "machine", machineId: "fs", online: false, lastSeenAt: 99 });
  const machines = c.get<Machine[]>(machineQueries.list().queryKey)!;
  assert.deepEqual(
    machines.map((m) => [m.id, m.online, m.lastSeenAt]),
    [
      ["host", true, 1],
      ["fs", false, 99],
    ],
  );
  assert.deepEqual(c.invalidated, []);
});

test("machine：列表里没有这台机器（刚加入）时重新取机器列表", () => {
  const c = fakeCache({ [k(machineQueries.list().queryKey)]: [machine("host", true)] });
  applyEvent(c.cache, { type: "machine", machineId: "new", online: true, lastSeenAt: 5 });
  assert.deepEqual(c.invalidated, [k(machineQueries.list().queryKey)]);
  assert.equal(c.get<Machine[]>(machineQueries.list().queryKey)!.length, 1);
});

test("machine：机器列表还没取过时不凭空造出数据", () => {
  const c = fakeCache();
  applyEvent(c.cache, { type: "machine", machineId: "fs", online: true, lastSeenAt: 5 });
  assert.equal(c.get(machineQueries.list().queryKey), undefined);
});

test("changed：每种资源作废各自的缓存，例行任务只作废那个 Bot 的", () => {
  const c = fakeCache();
  const events: ServerEvent[] = [
    { type: "changed", resource: "oncall" },
    { type: "changed", resource: "sprints" },
    { type: "changed", resource: "retros" },
    { type: "changed", resource: "kanbanTodos" },
    { type: "changed", resource: "machines" },
    { type: "changed", resource: "bots" },
    { type: "changed", resource: "chats" },
    { type: "changed", resource: "blockers" },
    { type: "changed", resource: "nudges" },
    { type: "changed", resource: "members" },
    { type: "changed", resource: "approvals" },
    { type: "changed", resource: "settings" },
    { type: "changed", resource: "knowledge" },
    { type: "changed", resource: "bookmarks" },
    { type: "changed", resource: "announcements" },
    { type: "changed", resource: "goals" },
    { type: "changed", resource: "tables" },
    { type: "changed", resource: "incidents" },
    { type: "changed", resource: "milestones" },
    { type: "changed", resource: "requests" },
    { type: "changed", resource: "snippets" },
    { type: "changed", resource: "standups" },
    { type: "changed", resource: "agendas" },
    { type: "changed", resource: "time-logs" },
    { type: "changed", resource: "canned-replies" },
    { type: "changed", resource: "todos" },
    { type: "changed", resource: "memory" },
    { type: "changed", resource: "bugs" },
    { type: "changed", resource: "providers" },
    { type: "changed", resource: "routines", botId: "b1" },
  ];
  for (const event of events) applyEvent(c.cache, event);
  assert.deepEqual(c.invalidated, [
    k(oncallQueries.list().queryKey),
    k(sprintQueries.list().queryKey),
    k(retroQueries.list().queryKey),
    k(kanbanTodoQueries.list().queryKey),
    k(todoQueries.list().queryKey),
    k(machineQueries.list().queryKey),
    k(botQueries.list().queryKey),
    k(bookmarkQueries.list().queryKey),
    k(["roles"]),
    k(chatQueries.list().queryKey),
    k(bookmarkQueries.list().queryKey),
    k(["approvals"]),
    k(["blockers"]),
    k(bugQueries.list().queryKey),
    k(snippetQueries.list().queryKey),
    k(["blockers"]),
    k(nudgeQueries.all()),
    k(["receipts"]),
    k(accountQueries.members().queryKey),
    k(announcementQueries.list().queryKey),
    k(goalQueries.list().queryKey),
    k(["roles"]),
    k(["roleHandoffs"]),
    k(["blockers"]),
    k(bugQueries.list().queryKey),
    k(milestoneQueries.list().queryKey),
    k(oncallQueries.list().queryKey),
    k(todoQueries.list().queryKey),
    k(["approvals"]),
    k(settingsQueries.settings().queryKey),
    k(oncallQueries.list().queryKey),
    k(standupQueries.all()),
    k(knowledgeQueries.list().queryKey),
    k(bookmarkQueries.list().queryKey),
    k(announcementQueries.list().queryKey),
    k(goalQueries.list().queryKey),
    k(tableQueries.list().queryKey),
    k(incidentQueries.list().queryKey),
    k(milestoneQueries.list().queryKey),
    k(requestList.queryKey),
    k(snippetQueries.list().queryKey),
    k(standupQueries.all()),
    k(agendaQueries.list().queryKey),
    k(timeLogQueries.list().queryKey),
    k(cannedRepliesQuery.queryKey),
    k(todoQueries.list().queryKey),
    k(kanbanTodoQueries.list().queryKey),
    k(teamMemoryQueries.memory().queryKey),
    k(bugQueries.list().queryKey),
    k(settingsQueries.providers().queryKey),
    k(routineQueries.list("b1").queryKey),
  ]);
});

test("成员或 Bot 被移除后刷新当前成员的催办和原文链接", () => {
  for (const resource of ["members", "bots"] as const) {
    const c = fakeCache();
    applyEvent(c.cache, { type: "changed", resource }, "me");
    assert.ok(c.invalidated.includes(k(nudgeQueries.list("me").queryKey)));
  }
});

test("run：恢复成执行中时直接标上这个 Bot，并重新取机器列表", () => {
  const c = fakeCache({ [k(botQueries.list().queryKey)]: [bot("a", false), bot("b", false)] });
  applyEvent(c.cache, {
    type: "run",
    chatId: "c-a",
    messageId: "m1",
    botId: "a",
    run: { id: "r1", status: "running", startedAt: 1 },
  });
  assert.deepEqual(
    c.get<Bot[]>(botQueries.list().queryKey)!.map((b) => b.running),
    [true, false],
  );
  assert.deepEqual(c.invalidated, [k(machineQueries.list().queryKey)]);
});

test("run：任务结束时不直接去掉标记，而是重新取 Bot 列表", () => {
  const c = fakeCache({ [k(botQueries.list().queryKey)]: [bot("a", true)] });
  applyEvent(c.cache, {
    type: "run",
    chatId: "c-a",
    messageId: "m1",
    botId: "a",
    run: { id: "r1", status: "succeeded", startedAt: 1, endedAt: 2 },
  });
  assert.equal(c.get<Bot[]>(botQueries.list().queryKey)![0]!.running, true);
  assert.deepEqual(c.invalidated, [
    k(botQueries.list().queryKey),
    k(machineQueries.list().queryKey),
    k(chatQueries.list().queryKey),
  ]);
});

test("login：只有完成时才重新取 provider 和设置", () => {
  const c = fakeCache();
  applyEvent(c.cache, {
    type: "login",
    loginId: "l1",
    providerId: "deepseek",
    step: { kind: "waiting", message: "正在验证…" },
  });
  assert.deepEqual(c.invalidated, []);
  applyEvent(c.cache, {
    type: "login",
    loginId: "l1",
    providerId: "deepseek",
    step: { kind: "done", message: "已接入" },
  });
  assert.deepEqual(c.invalidated, [
    k(settingsQueries.providers().queryKey),
    k(settingsQueries.settings().queryKey),
  ]);
});

const reply = (id: string, createdAt: number, parts: Message["parts"] = []): Message => ({
  id,
  chatId: "c",
  author: { kind: "bot", id: "a" },
  createdAt,
  parts,
  run: { id: `run-${id}`, status: "running", startedAt: createdAt },
});

const said = (id: string, createdAt: number): Message => ({
  id,
  chatId: "c",
  author: { kind: "member", id: "u" },
  createdAt,
  parts: [{ kind: "text", text: id }],
});

const loaded = (...messages: Message[]): MessagePages => ({
  pages: [{ messages, hasMore: false }],
  pageParams: [undefined],
});

const chat = (id: string, lastMessageAt?: number): Chat => ({
  id,
  kind: "group",
  unread: false,
  name: id,
  ...(lastMessageAt && { lastMessageAt }),
});

test("message：加进取过的对话，去重，更新对话的时间，回复开始时标上执行中", () => {
  const c = fakeCache({
    [k(chatQueries.messages("c").queryKey)]: loaded(said("m1", 1)),
    [k(chatQueries.list().queryKey)]: [chat("c", 1), chat("other", 5)],
    [k(botQueries.list().queryKey)]: [bot("a", false), bot("b", false)],
  });
  applyEvent(c.cache, { type: "message", message: reply("m2", 10) });
  applyEvent(c.cache, { type: "message", message: reply("m2", 10) });
  assert.deepEqual(
    flattenMessages(c.get(chatQueries.messages("c").queryKey)).map((m) => m.id),
    ["m1", "m2"],
  );
  assert.deepEqual(
    c.get<Chat[]>(chatQueries.list().queryKey)!.map((x) => x.lastMessageAt),
    [10, 5],
  );
  assert.equal(c.get<Chat[]>(chatQueries.list().queryKey)![0]?.preview, "正在处理");
  assert.deepEqual(
    c.get<Bot[]>(botQueries.list().queryKey)!.map((b) => b.running),
    [true, false],
  );
});

test("message：成员的消息不改 Bot 的执行状态；没取过的对话不凭空造列表", () => {
  const c = fakeCache({ [k(botQueries.list().queryKey)]: [bot("a", false)] });
  applyEvent(c.cache, { type: "message", message: said("m1", 1) });
  assert.equal(c.get(chatQueries.messages("c").queryKey), undefined);
  assert.equal(c.get<Bot[]>(botQueries.list().queryKey)![0]!.running, false);
  assert.deepEqual(c.invalidated, []);
});

test("message：已有的回复（取回来时已经有内容）不被事件里空的那份盖掉", () => {
  const c = fakeCache({
    [k(chatQueries.messages("c").queryKey)]: loaded(
      reply("m1", 1, [{ kind: "text", text: "已经写了" }]),
    ),
  });
  applyEvent(c.cache, { type: "message", message: reply("m1", 1) });
  assert.equal(flattenMessages(c.get(chatQueries.messages("c").queryKey))[0]!.parts.length, 1);
});

test("part.delta 和 part：流式追加文字，工具调用先执行中再有结果", () => {
  const c = fakeCache({ [k(chatQueries.messages("c").queryKey)]: loaded(reply("m1", 1)) });
  const at = { chatId: "c", messageId: "m1" };
  applyEvent(c.cache, { type: "part.delta", ...at, index: 0, text: "先看" });
  applyEvent(c.cache, { type: "part.delta", ...at, index: 0, text: "一下" });
  applyEvent(c.cache, { type: "part", ...at, index: 0, part: { kind: "text", text: "先看一下" } });
  const tool = { kind: "tool", id: "t1", tool: "bash", target: "uptime" } as const;
  applyEvent(c.cache, { type: "part", ...at, index: 1, part: { ...tool, state: "running" } });
  applyEvent(c.cache, {
    type: "part",
    ...at,
    index: 1,
    part: { ...tool, state: "ok", output: "up 3 days" },
  });
  applyEvent(c.cache, { type: "part.delta", ...at, index: 2, text: "正常" });
  assert.deepEqual(flattenMessages(c.get(chatQueries.messages("c").queryKey))[0]!.parts, [
    { kind: "text", text: "先看一下" },
    { ...tool, state: "ok", output: "up 3 days" },
    { kind: "text", text: "正常" },
  ]);
  assert.deepEqual(c.invalidated, []);
});

test("part.delta：重取回来的是完整段落后，针对旧下标的增量不重复追加", () => {
  const c = fakeCache({
    [k(chatQueries.messages("c").queryKey)]: loaded(
      reply("m1", 1, [
        { kind: "text", text: "完整的段落" },
        { kind: "tool", id: "t1", tool: "bash", target: "ls", state: "running" },
      ]),
    ),
  });
  applyEvent(c.cache, { type: "part.delta", chatId: "c", messageId: "m1", index: 0, text: "尾巴" });
  const parts = flattenMessages(c.get(chatQueries.messages("c").queryKey))[0]!.parts;
  assert.deepEqual(parts[0], { kind: "text", text: "完整的段落" });
  assert.deepEqual(c.invalidated, []);
});

test("part.delta 和 part：漏了事件（跳段、消息不在手里）时重新取这个对话，不打断正在取的", () => {
  const c = fakeCache({ [k(chatQueries.messages("c").queryKey)]: loaded(reply("m1", 1)) });
  applyEvent(c.cache, { type: "part.delta", chatId: "c", messageId: "m1", index: 2, text: "x" });
  applyEvent(c.cache, {
    type: "part",
    chatId: "c",
    messageId: "nope",
    index: 0,
    part: { kind: "text", text: "x" },
  });
  assert.deepEqual(c.kept, [
    k(chatQueries.messages("c").queryKey),
    k(chatQueries.messages("c").queryKey),
  ]);
  assert.deepEqual(flattenMessages(c.get(chatQueries.messages("c").queryKey))[0]!.parts, []);
});

test("run：重试原地换掉失败正文，翻页重放不会清空新进度或回退到旧任务", () => {
  const key = chatQueries.messages("c").queryKey;
  const old = reply("m1", 1, [{ kind: "notice", text: "任务失败。" }]);
  const c = fakeCache({ [k(key)]: loaded(old, said("m2", 3)) });
  const at = { chatId: "c", messageId: old.id, botId: "a" };
  const started: ServerEvent = {
    type: "run",
    ...at,
    run: { id: "r2", status: "running", startedAt: 5 },
    retry: {
      previousRunId: old.run!.id,
      parts: [{ kind: "tool", id: "t", tool: "read", state: "ok", target: "a" }],
    },
  };
  applyEvent(c.cache, started);
  applyEvent(c.cache, { type: "part.delta", ...at, index: 1, text: "新的内容" });
  applyEvent(c.cache, started);
  applyEvent(c.cache, { type: "run", ...at, run: { ...old.run!, status: "failed", endedAt: 4 } });
  const messages = flattenMessages(c.get(key));
  assert.deepEqual(
    messages.map((m) => m.id),
    ["m1", "m2"],
  );
  assert.deepEqual(messages[0], {
    ...old,
    run: started.run,
    parts: [...started.retry!.parts, { kind: "text", text: "新的内容" }],
  });
});

test("run：任务仍在执行时也同步自动重试的倒计时", () => {
  const key = chatQueries.messages("c").queryKey;
  const m = reply("m1", 1);
  const c = fakeCache({ [k(key)]: loaded(m) });
  for (const run of [{ ...m.run!, retryAt: 9000 }, m.run!]) {
    applyEvent(c.cache, { type: "run", chatId: "c", messageId: m.id, botId: "a", run });
    assert.deepEqual(flattenMessages(c.get(key))[0]!.run, run);
  }
});

test("run：更新那条回复的任务状态", () => {
  const c = fakeCache({ [k(chatQueries.messages("c").queryKey)]: loaded(reply("m1", 1)) });
  const run = { id: "run-m1", status: "cancelled", startedAt: 1, endedAt: 9 } as const;
  applyEvent(c.cache, { type: "run", chatId: "c", messageId: "m1", botId: "a", run });
  assert.deepEqual(flattenMessages(c.get(chatQueries.messages("c").queryKey))[0]!.run, run);
});

test("chatOfEvent：对话里的四种事件给出对话 id，其余的没有", () => {
  assert.equal(chatOfEvent({ type: "message", message: said("m", 1) }), "c");
  assert.equal(
    chatOfEvent({ type: "part.delta", chatId: "x", messageId: "m", index: 0, text: "" }),
    "x",
  );
  assert.equal(chatOfEvent({ type: "changed", resource: "bots" }), undefined);
});

test("refreshAfterConnect：只作废已经取到过数据的缓存", () => {
  const c = fakeCache();
  refreshAfterConnect(c.cache);
  assert.equal(c.predicates.length, 1);
  assert.equal(c.predicates[0]!({ state: { dataUpdatedAt: 0 } }), false);
  assert.equal(c.predicates[0]!({ state: { dataUpdatedAt: 1765700000000 } }), true);
});

test("parseEvent：认识的事件原样返回，其余的都忽略", () => {
  assert.deepEqual(parseEvent('{"type":"changed","resource":"bots"}'), {
    type: "changed",
    resource: "bots",
  });
  assert.equal(parseEvent("不是 JSON"), undefined);
  assert.equal(parseEvent('{"type":"将来才有的事件"}'), undefined);
  assert.equal(parseEvent("null"), undefined);
  assert.equal(parseEvent('"changed"'), undefined);
  assert.equal(parseEvent(new ArrayBuffer(2)), undefined);
});

test("新附件消息会刷新团队产物库", () => {
  const c = fakeCache();
  applyEvent(c.cache, {
    type: "message",
    message: {
      ...said("m1", 1),
      attachments: [{ id: "file", name: "报名.csv", mime: "text/csv", size: 10 }],
    },
  });
  assert.ok(c.invalidated.includes(k(fileQueries.artifacts().queryKey)));
});
test("文档通知刷新目录和被修改的阅读位置，组件停用可以通知所有已打开的文档", () => {
  const c = fakeCache();
  applyEvent(c.cache, { type: "doc.changed", docId: "weekly", seq: 5 });
  applyEvent(c.cache, { type: "doc.changed", docId: "weekly", seq: 5, allVersions: true });
  applyEvent(c.cache, { type: "doc.changed", docId: "*", seq: 0 });
  assert.deepEqual(c.invalidated, [
    k(fileQueries.artifacts().queryKey),
    k(["docs", "read", "weekly", "live"]),
    k(fileQueries.artifacts().queryKey),
    k(["docs", "read", "weekly"]),
    k(fileQueries.artifacts().queryKey),
    k(["docs", "read"]),
  ]);
});

test("设备专用事件只作废当前成员的查询，结束时清除已缓存的详情", () => {
  const owner = deviceQueries.requests("owner").queryKey;
  const another = deviceQueries.requests("another").queryKey;
  const c = fakeCache({
    [k(owner)]: [{ id: "approval", target: "/private/file" }, { id: "other" }],
    [k(another)]: [{ id: "approval" }],
  });
  const event = parseEvent('{"type":"device.request","id":"approval","status":"cancelled"}');
  assert.deepEqual(event, { type: "device.request", id: "approval", status: "cancelled" });
  assert.ok(event);
  applyEvent(c.cache, event);
  assert.deepEqual(c.invalidated, []);
  applyEvent(c.cache, event, "owner");
  assert.deepEqual(c.get(owner), [{ id: "other" }]);
  assert.deepEqual(c.get(another), [{ id: "approval" }]);
  assert.deepEqual(c.invalidated, [k(owner)]);
});

test("设备策略状态变化时重新读取设备和例行任务的设备状态", () => {
  const c = fakeCache();
  applyEvent(c.cache, { type: "changed", resource: "devices" }, "owner");
  assert.deepEqual(c.invalidated, [k(deviceQueries.all()), k(routineQueries.all())]);
});

test("其他成员修改标签后刷新团队索引", () => {
  const { cache, invalidated } = fakeCache();
  applyEvent(cache, { type: "changed", resource: "tags" });
  assert.deepEqual(invalidated, [k(["tags"])]);
});

test("新提及只刷新当前会话的收件箱", () => {
  const c = fakeCache();
  applyEvent(c.cache, { type: "message", message: said("@小周 请核对", 10) }, "zhou");
  assert.ok(c.invalidated.includes(k(chatQueries.inbox("zhou").queryKey)));
  assert.ok(!c.invalidated.includes(k(chatQueries.inbox("lin").queryKey)));
});

test("已读人数变化只刷新当前对话的阅读记录", () => {
  const c = fakeCache();
  const event = { type: "receipts", chatId: "a" } as const;
  assert.deepEqual(parseEvent(JSON.stringify(event)), event);
  applyEvent(c.cache, event);
  assert.deepEqual(c.invalidated, [k(["receipts", "a"])]);
});

test("撤回事件原位替换跨页引用，重放先前的编辑不能恢复正文", () => {
  const key = chatQueries.messages("c").queryKey;
  const original: Message = {
    id: "a",
    chatId: "c",
    createdAt: 1,
    author: { kind: "member", id: "u" },
    parts: [{ kind: "text", text: "原文" }],
  };
  const quotedReply = {
    ...original,
    id: "b",
    reference: { id: "a", author: original.author, text: "原文" },
  };
  const c = fakeCache({
    [k(key)]: {
      pages: [{ messages: [quotedReply] }, { messages: [original] }],
      pageParams: [undefined, "b"],
    },
  });
  const event: ServerEvent = {
    type: "message.updated",
    message: { ...original, editVersion: 2, parts: [], recalled: true },
  };
  assert.equal(chatOfEvent(event), "c");
  applyEvent(c.cache, event);
  applyEvent(c.cache, { type: "message.updated", message: { ...original, editVersion: 1 } });
  const rows = flattenMessages(c.get<MessagePages>(key));
  assert.deepEqual(
    rows.map((m) => m.id),
    ["a", "b"],
  );
  assert.equal(rows[0]?.recalled, true);
  assert.equal(rows[1]?.reference?.text, "已撤回");
  assert.ok(c.invalidated.includes(k(chatQueries.allSearches())));
});

test("分支里的回复刷新分支摘要，不顶替主对话的最后一条消息", () => {
  const key = chatQueries.list().queryKey;
  const c = fakeCache({ [k(key)]: [chat("main", 1)] });
  applyEvent(c.cache, { type: "message", message: said("reply", 2) });
  assert.deepEqual(c.get(key), [chat("main", 1)]);
  assert.deepEqual(c.invalidated, [k(["chats", "branches"])]);
});

test("回应重放不重复计数，不新增消息或作废旧页", () => {
  const key = chatQueries.messages("c").queryKey;
  const c = fakeCache({ [k(key)]: loaded(reply("m", 1)) });
  const event = {
    type: "reaction",
    chatId: "c",
    messageId: "m",
    memberId: "a",
    kind: "seen",
    active: true,
  } as const;
  assert.deepEqual(parseEvent(JSON.stringify(event)), event);
  assert.equal(chatOfEvent(event), "c");
  applyEvent(c.cache, event);
  applyEvent(c.cache, event);
  applyEvent(c.cache, { ...event, memberId: "b" });
  applyEvent(c.cache, { ...event, messageId: "older" });
  const read = () => flattenMessages(c.get(key));
  assert.equal(read().length, 1);
  assert.equal(read()[0]?.reactions?.length, 2);
  applyEvent(c.cache, { ...event, active: false });
  assert.deepEqual(read()[0]?.reactions, [{ kind: "seen", memberId: "b" }]);
  assert.deepEqual(c.invalidated, []);
});

test("消息置顶只刷新对应对话的置顶列表", () => {
  const c = fakeCache();
  applyEvent(c.cache, { type: "changed", resource: "pins", chatId: "c1" });
  assert.deepEqual(c.invalidated, [k(chatQueries.pins("c1").queryKey)]);
});
