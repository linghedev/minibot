/** 验证简报的成员范围、设备去重、日期、跳转和订阅。设计稿与正式页面使用同一个地址生成器。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat } from "@minibot/protocol/api";
import { paths } from "#lib/paths.ts";
import {
  briefingChats,
  briefingHref,
  briefingTime,
  decisionCount,
  visibleBriefing,
} from "./briefing.ts";
import { affectsBriefing, briefingQueries } from "./queries.ts";

const bot: Chat = { id: "personal", kind: "bot", botId: "b", unread: false };
const group: Chat = { id: "group", kind: "group", name: "校对", unread: false };

test("名单刷新后不显示已退出群，仅合计本人私有列表里仍有效的设备请求", () => {
  const chats = briefingChats(
    [
      bot,
      group,
      { ...group, id: "left", excludedUserIds: ["me"] },
      { ...group, id: "empty", memberUserIds: [] },
      { ...group, id: "fixed", memberUserIds: ["me"] },
      { ...group, id: "other", memberUserIds: ["someone"] },
    ],
    "me",
  );
  assert.deepEqual([...chats.keys()], ["personal", "group", "fixed"]);
  const request = { id: "a", chatId: "group", expiresAt: 101 };
  assert.equal(decisionCount(undefined, chats, 100), 0);
  assert.equal(
    decisionCount(
      [
        request,
        request,
        { ...request, id: "b", chatId: "personal" },
        { ...request, id: "c", expiresAt: 100 },
        { ...request, id: "d", chatId: "left" },
        { ...request, id: "e", chatId: "removed" },
      ],
      chats,
      100,
    ),
    2,
  );
});

test("已有的摘要和链接随退群一起更新，不修改账号缓存", () => {
  const entry = { at: 1, botId: "b", chatId: "group", messageId: "m", status: "failed" } as const;
  const data = {
    asOf: 1,
    timezone: "Asia/Shanghai",
    today: { failed: 1, succeeded: 0, partial: 0, running: 0, lost: 0 },
    activity: [entry],
    pending: [{ ...entry, kind: "reply" as const, id: "m" }],
  };
  const current = visibleBriefing(data, briefingChats([bot], "me"));
  assert.equal(current.today.failed, 0);
  assert.deepEqual(current.activity, []);
  assert.deepEqual(current.pending, []);
  assert.equal(data.today.failed, 1);
  assert.equal(data.pending.length, 1);
});

test("草稿和凭证按消息定位，漏跑用发生记录编号，保留设计稿前缀", () => {
  const message = { at: 1, botId: "b", chatId: "group", messageId: "a b#c" };
  const entry = { ...message, id: "once /", name: "巡检" };
  const routine = { ...entry, kind: "routine", routineId: "r" } as const;
  for (const base of ["", "/design"]) {
    const to = paths(base);
    const url = base + "/chats/group?message=a%20b%23c";
    assert.equal(briefingHref({ ...message, status: "succeeded" }, group, to), url);
    for (const state of ["pending", "unknown", "failed"] as const)
      assert.equal(briefingHref({ ...entry, kind: "draft", state }, group, to), url);
    assert.equal(briefingHref({ ...routine, status: "partial" }, group, to), url);
    assert.equal(
      briefingHref({ ...entry, kind: "credential", id: "c", chatId: bot.id }, bot, to),
      base + "/bots/b?message=a%20b%23c#secret-c",
    );
    for (const status of ["missed", "failed"] as const) {
      const item = {
        ...routine,
        status,
        messageId: status === "missed" ? message.messageId : undefined,
      };
      assert.equal(briefingHref(item, group, to), base + "/bots/b/routines?occurrence=once%20%2F");
    }
  }
});

test("团队日期跨年和夏令时结束后，仍能区分今天和昨天", () => {
  const eastern = briefingTime({
    asOf: Date.parse("2026-11-02T04:45:00Z"),
    timezone: "America/New_York",
  });
  assert.equal(eastern(Date.parse("2026-11-01T04:15:00Z")), "00:15");
  assert.equal(eastern(Date.parse("2026-11-01T03:45:00Z")), "昨天 23:45");
  assert.equal(eastern(Date.parse("2026-10-03T04:15:00Z")), "10-03 00:15");
  const shanghai = briefingTime({
    asOf: Date.parse("2027-01-01T00:00:00Z"),
    timezone: "Asia/Shanghai",
  });
  assert.equal(shanghai(Date.parse("2026-12-31T15:59:00Z")), "昨天 23:59");
  assert.equal(shanghai(Date.parse("2026-12-30T15:59:00Z")), "2026-12-30 23:59");
});

test("账号切换隔离缓存。任务和例行任务变化刷新，正文增量、已读、设备事件跳过", () => {
  assert.notDeepEqual(briefingQueries.list("me").queryKey, briefingQueries.list("other").queryKey);
  const message = { chatId: "g", messageId: "m" };
  assert.ok(
    affectsBriefing({
      type: "run",
      ...message,
      botId: "b",
      run: { id: "j", startedAt: 1, status: "lost" },
    }),
  );
  assert.ok(affectsBriefing({ type: "changed", resource: "routines", botId: "b" }));
  assert.ok(affectsBriefing({ type: "changed", resource: "chats" }));
  assert.ok(affectsBriefing({ type: "changed", resource: "connections" }));
  assert.ok(!affectsBriefing({ type: "part.delta", ...message, index: 0, text: "文本" }));
  assert.ok(
    !affectsBriefing({ type: "part", ...message, index: 0, part: { kind: "text", text: "完成" } }),
  );
  assert.ok(!affectsBriefing({ type: "read", chatId: "g", readAt: 2, unread: false }));
  assert.ok(!affectsBriefing({ type: "changed", resource: "devices" }));
});
