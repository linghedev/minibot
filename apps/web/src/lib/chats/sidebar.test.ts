import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Chat } from "@minibot/protocol/api";
import {
  filterConversations,
  readPreferences,
  sidebarItems,
  sidebarSections,
  sidebarSummary,
} from "./sidebar.ts";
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

test("Bot 和群聊的免打扰独立保存，未读条数和提及不受影响", () => {
  const prefs = readPreferences(
    '[["c1",{"muted":true}],["g",{"muted":true,"hidden":true}],["g2",{"muted":"true"}]]',
  );
  const list = sidebarItems(
    [bot],
    chats.map((c) => (c.id === "g" ? { ...c, unreadCount: 3, mentioned: true } : c)),
    prefs,
  );
  assert.deepEqual(
    list.filter((i) => i.pref.muted).map((i) => i.id),
    ["g", "c1"],
  );
  assert.equal(list[0]?.unreadCount, 3);
  assert.equal(list[0]?.mentioned, true);
});

test("个人归档优先于置顶和分组，刷新后仍能按名称或分组找回，恢复后保留置顶和未读", () => {
  const prefs = readPreferences(
    JSON.stringify([
      ["c1", { archived: true, pinned: true, group: "Release", unread: true }],
      ["g", { archived: true, group: "发布" }],
      ["g2", { archived: "true" }],
      ["deleted", { archived: true }],
    ]),
  );
  const sections = () => sidebarSections(sidebarItems([bot], chats, prefs));
  const before = sections();
  assert.deepEqual(
    before.archived.map((item) => item.id),
    ["g", "c1"],
  );
  assert.deepEqual(
    before.groups.map((item) => item.id),
    ["g2"],
  );
  assert.equal(
    before.bots.length + before.pinned.length + before.hidden.length + before.custom.size,
    0,
  );
  assert.deepEqual(
    filterConversations(before.archived, "  releASE ").map((item) => item.id),
    ["c1"],
  );
  assert.deepEqual(
    filterConversations(before.archived, "讨论").map((item) => item.id),
    ["g"],
  );
  assert.deepEqual(filterConversations(before.archived, "不存在"), []);
  for (const id of ["c1", "g"]) prefs.set(id, { ...prefs.get(id), archived: false });
  const restored = sections();
  assert.equal(restored.archived.length, 0);
  assert.deepEqual(
    restored.pinned.map((item) => [item.id, item.unread]),
    [["c1", true]],
  );
  assert.equal(restored.custom.get("发布")?.[0]?.id, "g");
  assert.equal(sidebarSections(sidebarItems([bot], chats, new Map())).bots.length, 1);
});
