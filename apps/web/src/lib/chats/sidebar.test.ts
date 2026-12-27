import assert from "node:assert/strict";
import { test } from "node:test";
import type { Bot, Chat } from "@minibot/protocol/api";
import { sidebarItems } from "./sidebar.ts";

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
  const items = sidebarItems([bot], chats, []);
  const byId = new Map(items.map((item) => [item.id, item]));
  assert.equal(byId.get("c1")?.bot?.id, bot.id);
  assert.equal(byId.get("g")?.name, "讨论");
  assert.equal(byId.get("g2")?.name, "讨论");
  assert.equal(byId.size, 3);
});
