/** 两个成员通过接口共同准备议程，验证并发、实时通知和历史回看。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Agenda, Invite, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("会议议程", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("同时添加后按最新顺序调整，结束后保留各项状态", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const path = "/api/agendas";
    assert.equal((await a.get(path)).status, 401);
    const password = "correct horse";
    const first = await a.post<SignedIn>("/api/setup", {
      name: "小何",
      email: "a@example.com",
      password,
    });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const second = await b.post<SignedIn>("/api/invites/" + invite.token + "/accept", {
      name: "小李",
      email: "b@example.com",
      password,
    });
    const page = new FakeSocket();
    deps.events.attach(
      page.asWebSocket(),
      (await deps.authenticate(second.setCookie[0]!.split(";")[0]!))!,
    );
    const body = {
      title: "发布计划",
      startsAt: Date.now(),
      memberIds: [first.body.member.id, second.body.member.id],
    };
    assert.equal((await a.post(path, { ...body, memberIds: ["missing"] })).status, 400);
    const agenda = (await a.post<Agenda>(path, body)).body;
    assert.equal(agenda.participants.length, 2);
    const url = path + "/" + agenda.id;
    const add = { action: "add", title: "版本范围", description: "确认待合入的改动", minutes: 10 };
    assert.equal((await b.patch(url, { ...add, minutes: 0 })).status, 400);
    await Promise.all([a.patch(url, add), b.patch(url, { ...add, title: "发布时间" })]);
    const read = async () => (await b.get<Agenda[]>(path)).body[0]!;
    const { items } = await read();
    assert.equal(items.length, 2);
    const itemId = items[1]!.id;
    await a.patch(url, { action: "move", itemId, direction: "up" });
    await b.patch(url, { action: "status", itemId, status: "discussed" });
    await a.patch(url, { action: "status", itemId: items[0]!.id, status: "skipped" });
    await a.patch(url, { action: "close", closed: true });
    assert.equal((await b.patch(url, add)).status, 409);
    assert.deepEqual(await read(), {
      ...agenda,
      closed: true,
      items: [
        { ...items[1], status: "discussed" },
        { ...items[0], status: "skipped" },
      ],
    });
    assert.deepEqual(
      page.sent.filter((e) => e.type === "changed" && e.resource === "agendas"),
      Array.from({ length: 7 }, () => ({ type: "changed", resource: "agendas" })),
    );
  });
});
