import assert from "node:assert/strict";
import { test } from "node:test";
import type { Milestone } from "@minibot/protocol/api";
import { teamDay, milestoneRows } from "./milestones.logic.ts";

test("团队时区跨年后才算逾期", () => {
  const now = Date.parse("2026-12-31T16:00:00Z");
  assert.equal(teamDay(now, "Asia/Shanghai"), "2027-01-01");
  assert.equal(teamDay(now, "America/New_York"), "2026-12-31");
});
function row(
  id: string,
  status: Milestone["status"],
  day: string,
  ownerId: string | null,
): Milestone {
  return { id, status, targetDate: "2027-01-" + day, name: id, ownerId, description: "" };
}
test("已完成不逾期，同日并列，按两项筛选后重算下一个到期日", () => {
  const items = [
    row("a", "completed", "01", null),
    row("b", "active", "01", "x"),
    row("c", "active", "02", "y"),
    row("d", "pending", "02", "x"),
    row("e", "active", "03", "x"),
  ];
  const rows = milestoneRows(items, "2027-01-02", "all", "all");
  assert.deepEqual(
    rows.filter((r) => r.overdue).map((r) => r.item.id),
    ["b"],
  );
  assert.deepEqual(
    rows.filter((r) => r.next).map((r) => r.item.id),
    ["c", "d"],
  );
  assert.deepEqual(
    milestoneRows(items, "2027-01-02", "active", "x")
      .filter((r) => r.next)
      .map((r) => r.item.id),
    ["e"],
  );
  assert.deepEqual(milestoneRows(items, "2027-01-02", "completed", "none"), [
    { item: items[0], overdue: false, next: false },
  ]);
});
