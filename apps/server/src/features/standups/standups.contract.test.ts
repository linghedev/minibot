import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, SignedIn, StandupDay } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("每日站会", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两位成员分别提交，跨团队午夜后只读，历史保留署名", async () => {
    let now = Date.parse("2026-12-27T15:59:00Z");
    const deps = await testDeps(t.db, {
      clock: { now: () => now, setTimer: () => () => undefined },
    });
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const url = "/api/standups";
    assert.equal((await a.get(url)).status, 401);
    const first = await a.post<SignedIn>("/api/setup", {
      name: "小王",
      email: "a@example.com",
      password: "test password",
    });
    await a.patch("/api/settings", { timezone: "Asia/Shanghai" });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const second = await b.post<SignedIn>("/api/invites/" + invite.token + "/accept", {
      name: "小李",
      email: "b@example.com",
      password: "test password",
    });
    const socket = new FakeSocket();
    const session = await deps.authenticate(second.setCookie[0]!.split(";")[0]!);
    assert.ok(session);
    deps.events.attach(socket.asWebSocket(), session);
    const day = "2026-12-27";
    const body = { day, yesterday: " 录入数据 ", today: "写文档", blockers: "" };
    assert.equal((await a.get(url + "?day=2026-02-30")).status, 400);
    assert.equal((await a.get(url + "?day=2026-12-28")).status, 400);
    assert.deepEqual((await a.put(url, { ...body, today: " " })).body, {
      error: "请填写今天的计划",
    });
    assert.equal((await a.put(url, { ...body, memberId: second.body.member.id })).status, 200);
    assert.deepEqual(socket.sent.at(-1), { type: "changed", resource: "standups" });
    const read = async (path = url) => (await b.get<StandupDay>(path)).body;
    assert.deepEqual((await read()).entries, [
      {
        memberId: first.body.member.id,
        name: "小王",
        yesterday: "录入数据",
        today: "写文档",
        blockers: "",
      },
    ]);
    await b.put(url, body);
    await a.put(url, { ...body, blockers: "等待评审" });
    const entries = (await read()).entries;
    assert.equal(entries.length, 2);
    assert.equal(entries.find((e) => e.memberId === first.body.member.id)?.blockers, "等待评审");
    now += 60000;
    assert.deepEqual((await read()).entries, []);
    assert.equal((await a.put(url, body)).status, 409);
    assert.deepEqual((await read(url + "?day=" + day)).entries, entries);
  });
});
