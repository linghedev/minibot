import assert from "node:assert/strict";
import { test } from "node:test";
import { firstOpenDay, rosterSections } from "./oncall.logic.ts";

test("个人列表保留团队交接，跨年班次在结束当天仍在值班，空档不提前换班", () => {
  const shifts = ["2026-12-30", "2026-12-31", "2027-01-03"].map((start, i) => ({
    start,
    end: i === 1 ? "2027-01-01" : start,
    id: start,
    memberId: String(i),
    note: start,
  }));
  const roster = { today: "2027-01-01", timezone: "Asia/Shanghai", shifts };
  assert.equal(firstOpenDay({ ...roster, today: "2026-12-30" }), "2027-01-02");
  assert.equal(firstOpenDay({ ...roster, today: "2027-01-02" }), "2027-01-02");
  const result = rosterSections(roster, "2");
  assert.equal(result.previous, shifts[0]);
  assert.equal(result.current, shifts[1]);
  assert.equal(result.next, shifts[2]);
  assert.deepEqual(result.upcoming, [shifts[2]]);
  assert.deepEqual(result.past, []);
  const gap = rosterSections({ ...roster, today: "2027-01-02" });
  assert.equal(gap.current, undefined);
  assert.equal(gap.previous, shifts[1]);
  assert.deepEqual(gap.past, [shifts[1], shifts[0]]);
});
