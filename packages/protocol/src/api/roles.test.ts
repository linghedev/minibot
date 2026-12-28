import assert from "node:assert/strict";
import { test } from "node:test";
import { searchRoles, roleWarning, type TeamRole } from "./roles.ts";
const member: TeamRole = {
  kind: "member",
  id: "1",
  name: "小林",
  role: { owns: "版本发布", skills: "竞品整理", avoid: "财务", editor: "小林", updatedAt: 1 },
};
const bot: TeamRole = {
  ...member,
  kind: "bot",
  id: "2",
  name: "小助理",
  role: { ...member.role!, owns: "竞品整理", avoid: "发布" },
};
test("按问题限制对象类型，负责优先，排除项不参与推荐", () => {
  const all = [member, bot];
  assert.deepEqual(searchRoles(all, "谁负责发布？"), [member]);
  assert.deepEqual(searchRoles(all, "哪个 Bot 做竞品整理"), [bot]);
  assert.deepEqual(searchRoles(all, "竞品整理"), [bot, member]);
  assert.deepEqual(searchRoles(all, "整理报表"), []);
  assert.deepEqual(searchRoles(all, "整理竞品"), [bot, member]);
  assert.deepEqual(searchRoles(all, "财务"), []);
  assert.deepEqual(searchRoles(all, "小助理"), [bot]);
});
test("匹配、未填写、明确不接、分工未覆盖", () => {
  assert.equal(roleWarning(member, "帮我发布"), undefined);
  assert.equal(roleWarning({ ...member, role: null }, "财务"), undefined);
  assert.match(roleWarning(bot, "发布版本")!, /不接/);
  assert.match(roleWarning(member, "设计图标")!, /没有明显匹配/);
});
