/** 群聊编辑请求要区分略过字段和显式清除成员及负责人。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { groupChatChanges } from "./group-chat-settings.logic.ts";

const open = { id: "group", kind: "group", name: "读书会", unread: false } as const;
const restricted = { ...open, memberBotIds: ["plan", "edit"], leadBotId: "plan" };

test("改名保留成员和负责人，也忽略成员的顺序", () => {
  assert.deepEqual(
    groupChatChanges(restricted, {
      name: "周末读书会",
      memberBotIds: ["edit", "plan"],
      leadBotId: "plan",
    }),
    { name: "周末读书会" },
  );
});

test("移出负责人时同时发送 null 清除负责人", () => {
  assert.deepEqual(
    groupChatChanges(restricted, {
      name: restricted.name,
      memberBotIds: ["edit"],
      leadBotId: null,
    }),
    { memberBotIds: ["edit"], leadBotId: null },
  );
});

test("清空成员列表开放给团队并保留负责人", () => {
  assert.deepEqual(
    groupChatChanges(restricted, {
      name: restricted.name,
      memberBotIds: [],
      leadBotId: "plan",
    }),
    { memberBotIds: [] },
  );
  assert.deepEqual(
    groupChatChanges(open, { name: open.name, memberBotIds: [], leadBotId: null }),
    {},
  );
});

test("限定群聊失去最后一个 Bot 后，只有主动选择允许全部才发送解除限制请求", () => {
  const empty = { ...open, memberBotIds: [] };
  const after = { name: "交接群", memberBotIds: [] };
  assert.deepEqual(groupChatChanges(empty, after, false), { name: after.name });
  assert.deepEqual(groupChatChanges(empty, after, true), after);
  assert.deepEqual(groupChatChanges(restricted, { ...after, name: restricted.name }, false), {
    leadBotId: null,
  });
});
