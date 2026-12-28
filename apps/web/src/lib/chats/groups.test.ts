/** 群名单、插话目标和群聊设置返回期间的实时事件。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@minibot/protocol/api";
import {
  groupActivity,
  groupRoster,
  mergeGroupSettings,
  participates,
  type GroupChat,
} from "./groups.ts";

const group: GroupChat = { id: "g", name: "集市", kind: "group", unread: false };
const people = ["a", "b", "c"].map((id) => ({ id, name: id, email: id + "@example.com" }));
const bots = [{ id: "x" }, { id: "y" }];

test("全员群排除已退出成员，固定名单保留顺序，纯人群和空群不会补回全部 Bot", () => {
  assert.deepEqual(groupRoster(group, people, bots), { people, bots });
  const everyone = { ...group, excludedUserIds: ["a"] };
  assert.equal(participates(everyone, "a"), false);
  assert.equal(participates(everyone, "new"), true);
  assert.deepEqual(groupRoster(everyone, people, bots).people, people.slice(1));
  const selected = { ...group, memberUserIds: ["c", "gone", "a"], memberBotIds: [] };
  assert.equal(participates(selected, "new"), false);
  assert.deepEqual(groupRoster(selected, people, bots), {
    people: [people[2], people[0]],
    bots: [],
  });
  assert.deepEqual(groupRoster({ ...selected, memberUserIds: [] }, people, bots), {
    people: [],
    bots: [],
  });
});

test("修改设置不丢失实时消息摘要和未读，退出再加入使用新的已读进度", () => {
  const current = {
    ...group,
    autoReply: true,
    unread: true,
    preview: "收到",
    lastMessageAt: 500,
    readAt: 100,
  };
  const lead = mergeGroupSettings(current, { ...group, leadBotId: "x" }, "a");
  assert.equal(lead.autoReply, undefined);
  assert.equal(lead.leadBotId, "x");
  assert.equal(lead.preview, "收到");
  assert.equal(lead.unread, true);
  const exited = mergeGroupSettings(lead, { ...group, excludedUserIds: ["a"] }, "a");
  assert.equal(exited.unread, false);
  const joined = mergeGroupSettings(exited, { ...group, readAt: 500 }, "a");
  assert.equal(joined.readAt, 500);
  assert.equal(joined.excludedUserIds, undefined);
});

const working = (id: string): Message => ({
  id,
  chatId: group.id,
  author: { kind: "bot", id },
  createdAt: 0,
  parts: [],
  run: { id, status: "running", startedAt: 0 },
});

test("例行任务和独立协作显示执行状态，但不能插话", () => {
  const independent = working("b");
  independent.run!.independent = true;
  const { active, running } = groupActivity([
    working("a"),
    independent,
    { ...working("c"), fireId: "f" },
  ]);
  assert.deepEqual([...active], ["a", "b", "c"]);
  assert.deepEqual([...running], ["a"]);
});
