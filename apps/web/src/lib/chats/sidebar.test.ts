import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Chat } from "@minibot/protocol/api";
import { readPreferences, sidebarItems, sidebarSections, sidebarSummary } from "./sidebar.ts";
import { unavailableModels } from "./availability.ts";

const bot: Bot = {
  id: "one",
  chatId: "c1",
  name: "团队助手",
  prompt: "",
  memory: "",
  thinking: "off",
  running: false,
};
const chats: Chat[] = [
  { id: "c1", kind: "bot", botId: bot.id, unread: false, lastMessageAt: 50 },
  { id: "g", kind: "group", name: "讨论", unread: true, lastMessageAt: 90 },
  { id: "g2", kind: "group", name: "讨论", unread: false, lastMessageAt: 80 },
];

test("消息搜索用对话编号定位 Bot，同名群聊分别保留", () => {
  const items = sidebarItems([bot], chats, new Map());
  const byId = new Map(items.map((item) => [item.id, item]));
  assert.equal(byId.get("c1")?.bot?.id, bot.id);
  assert.equal(byId.get("g")?.name, "讨论");
  assert.equal(byId.get("g2")?.name, "讨论");
  assert.equal(byId.size, 3);
});

test("退出群聊后侧栏仍能找到群，服务端或本机残留的未读不显示", () => {
  const group: Chat = {
    id: "g",
    kind: "group",
    name: "讨论",
    unread: true,
    excludedUserIds: ["me"],
  };
  const prefs = new Map([["g", { pinned: true, unread: true }]]);
  const observer = sidebarItems([], [group], prefs, "me")[0]!;
  assert.equal(observer.observing, true);
  assert.equal(observer.unread, false);
  assert.equal(observer.group, group);
  const current = sidebarItems([], [group], prefs, "other")[0]!;
  assert.equal(current.observing, false);
  assert.equal(current.unread, true);
});

test("置顶和隐藏的对话只出现一次，取消后回原组，同名群聊按 id 区分", () => {
  const prefs = readPreferences(
    JSON.stringify([
      ["c1", { pinned: true, group: "进度" }],
      ["g", { pinned: true, hidden: true, group: "进度" }],
      ["g2", { group: "进度", unread: true }],
      ["deleted", { pinned: true }],
    ]),
  );
  const list = sidebarItems([bot], chats, prefs);
  assert.deepEqual(
    list.map((m) => m.id),
    ["g", "g2", "c1"],
  );
  const first = sidebarSections(list);
  assert.deepEqual(
    first.pinned.map((m) => m.id),
    ["c1"],
  );
  assert.deepEqual(
    first.hidden.map((m) => m.id),
    ["g"],
  );
  assert.deepEqual(
    first.custom.get("进度")?.map((m) => [m.id, m.unread]),
    [["g2", true]],
  );
  prefs.set("c1", { ...prefs.get("c1"), pinned: false });
  assert.deepEqual(
    sidebarSections(sidebarItems([bot], chats, prefs))
      .custom.get("进度")
      ?.map((m) => m.id),
    ["g2", "c1"],
  );
});

test("异常的本地记录不能让侧栏崩溃，机器异常和摘要不重复", () => {
  assert.equal(readPreferences("不是 JSON").size, 0);
  const prefs = readPreferences('[null, ["g", {"group":{}, "hidden":"yes"}]]');
  assert.equal(prefs.get("g")?.hidden, false);
  assert.equal(prefs.get("g")?.group, undefined);
  assert.equal(sidebarSummary("机器离线", "机器离线，未执行。"), "机器离线，未执行。");
  assert.equal(sidebarSummary("正在处理", "## **活动安排**\n\n后文"), "正在处理 · 活动安排");
  assert.equal(sidebarSummary("", undefined), "还没有消息");
});

test("Bot 优先使用自己的模型，默认模型未选或已经断开时给出恢复入口", () => {
  const providers = [
    { id: "p", name: "示例", models: ["p/m"], thinkingModels: [], auth: [], connected: true },
  ];
  const other = { ...bot, id: "two", model: "p/m" };
  assert.deepEqual([...unavailableModels([bot, other], providers, undefined)], ["one"]);
  assert.equal(unavailableModels([bot, other], providers, "p/m").size, 0);
  assert.deepEqual(
    [...unavailableModels([bot, other], [{ ...providers[0]!, connected: false }], "p/m")],
    ["one", "two"],
  );
});
