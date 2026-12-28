/** 编辑群聊要区分未修改、全员、指定和空名单。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createChatBodySchema, updateChatBodySchema } from "@minibot/protocol/api";
import {
  groupBots,
  groupChatChanges,
  groupPeople,
  suggestedGroupName,
  toggleMember,
} from "./group-chat-settings.logic.ts";

const open = { id: "group", kind: "group", name: "读书会", unread: false } as const;
const restricted = { ...open, memberBotIds: ["plan", "edit"], leadBotId: "plan" };
const restrictedBots = { memberBotIds: ["plan", "edit"], leadBotId: "plan", autoReply: false };
const allBots = { memberBotIds: null, leadBotId: null, autoReply: false };

test("两个窗口同时增删指定 Bot，提交双方的选择，按最新名单校验", () => {
  const latest = { ...restricted, memberBotIds: ["plan"] };
  const more = ["plan", "edit", "draw"];
  const merged = groupBots(latest, { base: restricted, ids: more, reply: "lead:plan" });
  assert.deepEqual(merged, { ids: ["plan", "draw"], reply: "lead:plan", conflict: false });
  assert.deepEqual(
    groupBots(
      { ...restricted, memberBotIds: more },
      { base: restricted, ids: ["plan"], reply: "lead:plan" },
    ),
    merged,
  );
  const changes = groupChatChanges(latest, {
    name: restricted.name,
    botScope: "selected",
    memberBotIds: merged.ids,
    leadBotId: "plan",
  });
  assert.deepEqual(updateChatBodySchema.parse(changes), {
    botScope: "selected",
    memberBotIds: ["plan", "draw"],
    expected: { ...restrictedBots, memberBotIds: ["plan"] },
  });
  assert.deepEqual(groupBots(latest, undefined).ids, ["plan"]);
  assert.deepEqual(groupBots(undefined, undefined), { ids: [], reply: "auto", conflict: false });
});

test("并发切换全部或纯人群、合并后恰好移走全部 Bot 时要求刷新", () => {
  const base = { ...open, memberBotIds: ["plan", "edit"] };
  const local = { base, ids: ["plan"], reply: "mention" };
  for (const ids of [undefined, [], ["edit"]]) {
    assert.ok(groupBots({ ...open, memberBotIds: ids }, local).conflict);
    assert.ok(groupBots({ ...open, memberBotIds: local.ids }, { ...local, ids }).conflict);
  }
  assert.equal(groupBots(open, { ...local, ids: undefined }).conflict, false);
});

test("双方指定不同负责人或移走对方选的负责人时要求刷新，未冲突的接话设置跟随最新值", () => {
  const base = { ...open, memberBotIds: ["plan", "edit"] };
  const assign = { base, ids: base.memberBotIds, reply: "lead:edit" };
  assert.ok(groupBots(restricted, assign).conflict);
  assert.ok(groupBots({ ...open, memberBotIds: ["plan"] }, assign).conflict);
  assert.ok(groupBots(restricted, { base, ids: ["edit"], reply: "mention" }).conflict);
  assert.deepEqual(groupBots(restricted, { base, ids: ["plan"], reply: "mention" }), {
    ids: ["plan"],
    reply: "lead:plan",
    conflict: false,
  });
});

test("编辑时不覆盖别人自行进退群的选择，恢复全员才重新邀请退出的人", () => {
  const members = ["a", "b", "c", "d"].map((id) => ({ id }));
  const initial = { ...open, memberUserIds: ["a", "b"] };
  const edits = groupPeople(members, initial, undefined).edit(["a", "b", "d"]);
  const current = { ...open, memberUserIds: ["a", "c"] };
  assert.deepEqual(groupPeople(members, current, edits).ids, ["a", "c", "d"]);
  assert.deepEqual(
    groupChatChanges(current, {
      name: "春季",
      botScope: "all",
      memberUserIds: current.memberUserIds,
    }),
    { name: "春季", expected: { name: current.name } },
  );
  const all = { ...open, excludedUserIds: ["b"] };
  assert.deepEqual(
    groupPeople(members, all, undefined).people.map((p) => p.id),
    ["a", "c", "d"],
  );
  assert.deepEqual(groupPeople(members, all, null).people, members);
  assert.deepEqual(groupPeople(members, undefined, undefined).ids, undefined);
});

test("改名保留成员、接话方式和自行退出记录，忽略名单的顺序", () => {
  assert.deepEqual(
    groupChatChanges(
      { ...restricted, excludedUserIds: ["left"] },
      {
        name: "周末读书会",
        botScope: "selected",
        memberBotIds: ["edit", "plan"],
        leadBotId: "plan",
      },
    ),
    { name: "周末读书会", expected: { name: restricted.name } },
  );
  assert.deepEqual(
    groupChatChanges(
      { ...open, autoReply: true, memberUserIds: ["a", "b"] },
      {
        name: open.name,
        memberUserIds: ["b", "a"],
        autoReply: true,
        botScope: "all",
      },
    ),
    {},
  );
});

test("移出负责人会清空负责人，自动接话和负责人可以相互切换", () => {
  assert.deepEqual(
    groupChatChanges(restricted, {
      name: restricted.name,
      botScope: "selected",
      memberBotIds: ["edit"],
      leadBotId: null,
    }),
    { botScope: "selected", memberBotIds: ["edit"], leadBotId: null, expected: restrictedBots },
  );
  assert.deepEqual(
    groupChatChanges(restricted, {
      name: open.name,
      botScope: "selected",
      memberBotIds: ["plan", "edit"],
      autoReply: true,
    }),
    { leadBotId: null, autoReply: true, expected: restrictedBots },
  );
  assert.deepEqual(
    groupChatChanges(
      { ...open, autoReply: true },
      {
        name: open.name,
        botScope: "all",
        leadBotId: "plan",
        autoReply: false,
      },
    ),
    { leadBotId: "plan", autoReply: false, expected: { ...allBots, autoReply: true } },
  );
});

test("明确清空 Bot 后仍能纯聊天，恢复全部范围单独提交", () => {
  const empty = { ...open, memberBotIds: [] };
  const body = { name: open.name, memberBotIds: [], botScope: "selected" as const };
  assert.deepEqual(groupChatChanges(open, body), {
    botScope: "selected",
    memberBotIds: [],
    expected: allBots,
  });
  assert.deepEqual(groupChatChanges(empty, body), {});
  assert.deepEqual(groupChatChanges(empty, { name: open.name, botScope: "all" }), {
    botScope: "all",
    expected: { ...allBots, memberBotIds: [] },
  });
});

test("人员名单可清空，自行退出仅在明确重新邀请全员时撤销", () => {
  const everyone = { name: open.name, botScope: "all" as const };
  const excluded = { ...open, excludedUserIds: ["a"] };
  assert.deepEqual(groupChatChanges(excluded, everyone), {});
  assert.deepEqual(groupChatChanges(excluded, everyone, true), {
    memberUserIds: null,
    expected: { memberUserIds: null, excludedUserIds: ["a"] },
  });
  assert.deepEqual(groupChatChanges({ ...open, memberUserIds: [] }, everyone), {
    memberUserIds: null,
    expected: { memberUserIds: [], excludedUserIds: [] },
  });
  assert.deepEqual(groupChatChanges(open, { ...everyone, memberUserIds: [] }), {
    memberUserIds: [],
    expected: { memberUserIds: null, excludedUserIds: [] },
  });
  assert.deepEqual(toggleMember(["a", "b"], "b"), ["a"]);
  assert.deepEqual(toggleMember(["a"], "b"), ["a", "b"]);
});

test("默认名称包含成员姓名，长名称不会截断代理对或超过接口限制", () => {
  assert.equal(suggestedGroupName([{ name: "小王" }, { name: "编辑" }]), "小王、编辑");
  const name = suggestedGroupName(Array.from({ length: 20 }, () => ({ name: "1234567𠮷和张" })));
  assert.equal(name, "1234567…、1234567…、1234567…等 20 位");
  assert.ok(createChatBodySchema.safeParse({ name }).success);
});
