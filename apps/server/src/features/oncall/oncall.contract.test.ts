import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, OncallRoster, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队值班", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("日期闭区间互斥，交接归本人，开班后锁定安排", async () => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    const url = "/api/oncall";
    assert.equal((await a.get(url)).status, 401);
    const account = { name: "小陈", email: "a@example.com", password: "correct horse" };
    const first = (await a.post<SignedIn>("/api/setup", account)).body.member.id;
    const invite = (await a.post<Invite>("/api/invites")).body;
    const second = (
      await b.post<SignedIn>(`/api/invites/${invite.token}/accept`, {
        ...account,
        name: "小张",
        email: "b@example.com",
      })
    ).body.member.id;
    const read = async () => (await b.get<OncallRoster>(url)).body;
    const { today } = await read();
    const day = (offset: number) =>
      new Date(Date.parse(today) + offset * 86400000).toISOString().slice(0, 10);
    const schedule = { kind: "schedule", memberId: first, start: today, end: today };
    for (const start of ["2026-02-30", day(-1), day(1)])
      assert.equal((await a.post(url, { ...schedule, start })).status, 400);
    assert.equal((await a.post(url, schedule)).status, 200);
    const id = (await read()).shifts[0]!.id;
    for (const kind of ["assign", "cancel"])
      assert.equal((await a.post(url, { kind, id, from: first, memberId: second })).status, 409);
    const note = { kind: "note", id, note: "  关注发布  " };
    assert.equal((await b.post(url, note)).status, 409);
    assert.equal((await a.post(url, note)).status, 200);
    assert.equal((await read()).shifts[0]!.note, "关注发布");
    const range = { ...schedule, start: day(1), end: day(3) };
    const results = await Promise.all([
      a.post(url, range),
      b.post(url, { ...range, memberId: second }),
    ]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    assert.deepEqual((await b.post(url, { ...range, start: day(3), end: day(4) })).body, {
      error: `${day(1)} 至 ${day(3)} 已安排值班，请换一个日期`,
    });
    const future = (await read()).shifts[1]!;
    const from = future.memberId,
      memberId = from === first ? second : first;
    const cancel = { kind: "cancel", from, id: future.id };
    assert.equal(
      (await (from === first ? a : b).post(url, { ...note, id: future.id })).status,
      409,
    );
    assert.equal((await a.post(url, { ...cancel, kind: "assign", memberId })).status, 200);
    assert.equal((await read()).shifts[1]!.memberId, memberId);
    assert.equal((await b.post(url, cancel)).status, 409);
    assert.equal((await b.post(url, { ...cancel, from: memberId })).status, 200);
    assert.equal((await read()).shifts.length, 1);
  });
});
