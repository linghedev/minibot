/** 通过两位成员的会话验证事故历史和并发处理。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Incident, Invite, SessionState } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("事故", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两人同时追加不丢记录，恢复后才能复盘，历史按发生时间排列", async () => {
    const { http, events } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    const url = "/api/incidents";
    assert.equal((await a.get(url)).status, 401);
    await a.post("/api/setup", { name: "小王", email: "a@example.com", password: "passwordA" });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const session = (
      await b.post<SessionState>(`/api/invites/${invite.token}/accept`, {
        name: "小李",
        email: "b@example.com",
        password: "passwordB",
      })
    ).body;
    assert.ok(session.state === "signedIn");
    const socket = new FakeSocket();
    events.attach(socket.asWebSocket(), { sessionId: "b", member: session.member });
    const notices: unknown[] = [];
    socket.send = (text) => void notices.push(JSON.parse(text));
    const body = {
      title: " 登录异常 ",
      occurredAt: 10000,
      description: "登录超时",
      impact: "所有用户",
      ownerId: session.member.id,
    };
    for (const patch of [
      { title: " " },
      { ownerId: "unknown" },
      { occurredAt: Date.now() + 60000 },
    ]) {
      assert.equal((await a.post(url, { ...body, ...patch })).status, 400);
    }
    const incident = (await a.post<Incident>(url, body)).body;
    assert.equal(incident.owner, "小李");
    assert.equal(incident.status, "active");
    assert.equal(incident.title, "登录异常");
    const path = `${url}/${incident.id}/actions`;
    const review = { kind: "review", cause: "连接池耗尽", improvement: "限制并发" };
    assert.equal((await b.post(path, review)).status, 409);
    assert.equal((await a.post(path, { kind: "note", text: " " })).status, 400);
    await Promise.all([
      a.post(path, { kind: "note", text: "扩容" }),
      b.post(path, { kind: "note", text: "排查慢查询" }),
    ]);
    assert.equal((await b.post<Incident>(path, { kind: "recover" })).body.status, "recovered");
    assert.equal((await a.post(path, { kind: "recover" })).status, 409);
    assert.equal((await b.post(path, { ...review, cause: " " })).status, 400);
    assert.equal(
      (await a.post<Incident>(path, { kind: "note", text: "观察正常" })).body.status,
      "recovered",
    );
    const result = (await b.post<Incident>(path, review)).body;
    assert.equal(result.status, "reviewed");
    assert.deepEqual(
      result.timeline
        .slice(0, 2)
        .map((e) => e.author)
        .toSorted(),
      ["小李", "小王"],
    );
    assert.deepEqual(
      result.timeline.map((e) => e.kind),
      ["note", "note", "recover", "note", "review"],
    );
    assert.equal((await a.post(path, review)).status, 409);
    await a.post(url, { ...body, occurredAt: 1000 });
    assert.deepEqual((await a.get<Incident[]>(url)).body[0], result);
    assert.deepEqual(
      notices,
      Array.from({ length: 7 }, () => ({ type: "changed", resource: "incidents" })),
    );
  });
});
