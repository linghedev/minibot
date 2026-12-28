/** 用固定时间验证团队日期、跨天提醒、各业务的去重，以及公开摘要的字段限制。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { FAILURE_WINDOW, presentBriefing, presentTeamBrief } from "./briefing.presenter.ts";

type Snapshot = Parameters<typeof presentBriefing>[0];
type Reply = Snapshot["replies"][number];
const asOf = Date.parse("2026-11-02T04:59:59Z");
const expired = asOf - FAILURE_WINDOW - 1;
const chats: Snapshot["chats"] = new Map([
  ["group", { id: "group", name: "早班", botId: null, botName: null }],
  ["direct", { id: "direct", name: null, botId: "bot", botName: "校对" }],
]);

function reply(id: string, status: Reply["status"], at = asOf): Reply {
  return {
    id,
    status,
    chatId: "group",
    botId: "bot",
    messageId: id,
    startedAt: new Date(at - 1000),
    endedAt: status === "running" ? null : new Date(at),
    fireId: null,
  };
}

function snapshot(over: Partial<Snapshot>) {
  return presentBriefing({
    asOf,
    timezone: "America/New_York",
    chats,
    current: () => undefined,
    routines: [],
    drafts: [],
    connections: [],
    replies: [],
    ...over,
  });
}

test("夏令时结束的二十五小时都按完成时间计入今天，跨天执行和失联沿用实时状态", () => {
  const midnight = Date.parse("2026-11-01T04:00:00Z");
  const result = snapshot({
    replies: [
      reply("midnight", "succeeded", midnight),
      reply("yesterday", "failed", midnight - 1),
      reply("expired", "failed", expired),
      reply("active", "running", expired),
      reply("lost", "running", expired),
      reply("new", "running"),
      reply("later", "failed", asOf + 1),
      reply("cancelled", "cancelled"),
      { ...reply("left", "failed"), chatId: "left" },
    ],
    current: (id) =>
      id === "lost" || id === "new"
        ? {
            id,
            startedAt: expired,
            status: id === "lost" ? "lost" : "partial",
            endedAt: id === "new" ? asOf : undefined,
          }
        : undefined,
  });
  assert.deepEqual(result.today, { succeeded: 1, failed: 0, partial: 1, running: 1, lost: 1 });
  assert.deepEqual(
    result.activity.map((item) => item.messageId),
    ["new", "midnight", "active", "lost"],
  );
  assert.deepEqual(
    result.pending.map((item) => item.id),
    ["new", "yesterday"],
  );
});

test("未决草稿、待填卡片和漏跑长期保留，作废、已填、已停用和过期失败不提醒", () => {
  const card = { chatId: "group", messageId: "request" };
  const connection = {
    id: "shared",
    name: "待填",
    enabled: true,
    status: "waiting",
    card,
    updatedAt: expired,
  } as const;
  const draft = {
    state: "pending" as const,
    id: "shared",
    botId: "bot",
    chatId: "group",
    messageId: "draft",
    name: "草稿",
    at: expired,
  };
  const occurrence = {
    id: "occurrence",
    botId: "bot",
    chatId: "group",
    routineId: "r",
    name: "巡检",
    at: expired,
  };
  const result = snapshot({
    replies: [
      reply("request", "partial"),
      reply("draft", "failed"),
      { ...reply("recovered", "partial"), fireId: "recovered" },
      { ...reply("failed", "failed"), fireId: "still" },
    ],
    connections: [
      connection,
      { ...connection, updatedAt: asOf },
      { ...connection, id: "disabled", enabled: false },
      { ...connection, id: "filled", status: "connected" },
      { ...connection, id: "void", card: undefined },
      { ...connection, id: "hidden", card: { ...card, chatId: "left" } },
    ],
    drafts: [draft, draft, { ...draft, chatId: "left", id: "hidden" }],
    routines: [
      { ...occurrence, status: "missed" },
      { ...occurrence, id: "hidden", status: "missed", chatId: "left" },
      { ...occurrence, id: "old", status: "partial" },
      { ...occurrence, id: "still", status: "failed", messageId: "failed", at: asOf - 1 },
    ],
  });
  assert.deepEqual(
    result.pending.map(({ kind, id }) => [kind, id]),
    [
      ["credential", "shared"],
      ["routine", "still"],
      ["routine", "occurrence"],
      ["draft", "shared"],
    ],
  );
  assert.equal(result.today.failed, 2);
  assert.equal(result.today.partial, 2);
});

test("投递中只通知所在会话的网页刷新，失败与送达未知限一周且可定位原卡片", () => {
  const entry = { botId: "bot", chatId: "group", name: "活动客户", at: asOf };
  const sending = { ...entry, id: "sending", messageId: "a", state: "sending" as const };
  assert.equal(snapshot({ drafts: [{ ...sending, chatId: "left" }] }).hasSendingDrafts, undefined);
  assert.equal(
    snapshot({ drafts: [sending], internal: new Set(["a"]) }).hasSendingDrafts,
    undefined,
  );
  const result = snapshot({
    drafts: [
      sending,
      { ...entry, id: "failed", messageId: "b", state: "failed" },
      { ...entry, id: "unknown", messageId: "c", state: "unknown", at: asOf - 1 },
      { ...entry, id: "old", messageId: "d", state: "failed", at: expired },
    ],
    replies: [reply("b", "failed"), reply("c", "failed")],
  });
  assert.equal(result.hasSendingDrafts, true);
  assert.deepEqual(
    result.pending.map((item) => item.id),
    ["failed", "unknown"],
  );
  const text = presentTeamBrief(result, chats);
  assert.doesNotMatch(text, /活动客户|sending/);
  assert.deepEqual(
    JSON.parse(text).pending.map((item: { status: string; url: string }) => [
      item.status,
      item.url,
    ]),
    [
      ["failed", "/chats/group?message=b"],
      ["unknown", "/chats/group?message=c"],
    ],
  );
});

test("模型只见经内部消息核对的状态和入口，最多列出二十项，不带外发目标、凭证名和指令", () => {
  const entry = { name: "不能外传", botId: "bot", chatId: "group", at: asOf };
  const result = snapshot({
    internal: new Set(["a/b", "card"]),
    drafts: [
      { ...entry, id: "target", messageId: "a/b", state: "pending" },
      { ...entry, id: "external", messageId: "external", state: "pending" },
    ],
    connections: [
      {
        id: "private",
        name: "不能外传",
        enabled: true,
        status: "waiting",
        updatedAt: asOf - 1,
        card: { chatId: "direct", messageId: "card" },
      },
    ],
    routines: [
      { ...entry, id: "once +", status: "missed", routineId: "r", at: asOf - 2 },
      { ...entry, id: "external", status: "failed", routineId: "r", messageId: "external" },
    ],
    replies: Array.from({ length: 21 }, (_, i) => reply("failed-" + i, "failed", asOf - 10 - i)),
  });
  const text = presentTeamBrief(result, chats);
  assert.doesNotMatch(text, /不能外传|external|private|target/);
  const { pending, pendingCount, asOf: local } = JSON.parse(text);
  assert.equal(pendingCount, 24);
  assert.equal(pending.length, 20);
  assert.equal(local, "2026-11-01 23:59");
  assert.deepEqual(pending[0], {
    kind: "draft",
    status: "waiting",
    bot: "校对",
    chat: "早班",
    at: local,
    url: "/chats/group?message=a%2Fb",
  });
  assert.equal(pending[1].url, "/bots/bot?message=card");
  assert.equal(pending[2].url, "/bots/bot/routines?occurrence=once%20%2B");
});
