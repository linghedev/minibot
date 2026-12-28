/** 用两个成员验证团队共享、来源定位和解除冲突。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Blocker, Chat, Message, Invite, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队阻塞", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员从群聊记录，跟进人解除，重复解除不覆盖结果", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const url = "/api/blockers";
    assert.equal((await b.get(url)).status, 401);
    const password = "correct horse";
    await a.post("/api/setup", { name: "小陈", email: "chen@example.com", password });
    const {
      body: { token },
    } = await a.post<Invite>("/api/invites");
    const member = await b.post<SignedIn>(`/api/invites/${token}/accept`, {
      name: "小林",
      email: "lin@example.com",
      password,
    });
    const ownerId = member.body.member.id;
    const chat = (await a.post<Chat>("/api/chats", { name: "发布" })).body;
    const message = (await a.post<Message>(`/api/chats/${chat.id}/messages`, { text: "缺少样例" }))
      .body;
    const page = new FakeSocket();
    deps.events.attach(
      page.asWebSocket(),
      (await deps.authenticate(member.setCookie[0]!.split(";")[0]!))!,
    );
    const body = { problem: " 缺少样例 ", impact: "导入联调", ownerId, messageId: message.id };
    assert.deepEqual((await a.post(url, { ...body, impact: " " })).body, {
      error: "请填写影响范围",
    });
    assert.deepEqual((await a.post(url, { ...body, ownerId: "missing" })).body, {
      error: "没有这个跟进人",
    });
    assert.deepEqual((await a.post(url, { ...body, messageId: "missing" })).body, {
      error: "原消息不存在",
    });
    assert.equal((await a.post(url, body)).status, 200);
    const [item] = (await b.get<Blocker[]>(url)).body;
    assert.deepEqual(item?.source, { messageId: message.id, chatId: chat.id, botId: null });
    assert.equal(item?.problem, "缺少样例");
    assert.equal(item?.ownerId, ownerId);
    assert.equal(item?.resolvedAt, null);
    const path = `${url}/${item.id}/resolve`;
    assert.equal((await b.post(path, { result: "已补齐" })).status, 200);
    assert.equal((await a.post(path, { result: "其他" })).status, 409);
    const [done] = (await a.get<Blocker[]>(url)).body;
    assert.equal(done?.result, "已补齐");
    assert.ok(done.resolvedAt && done.resolvedAt >= done.createdAt);
    assert.deepEqual(
      page.sent.filter((e) => (e as { resource?: string }).resource === "blockers"),
      Array.from({ length: 2 }, () => ({ type: "changed", resource: "blockers" })),
    );
    const manual = { problem: "缺少权限", impact: "无法发布", ownerId };
    assert.equal((await b.post(url, manual)).status, 200);
    const [pending] = (await a.get<Blocker[]>(url)).body;
    assert.equal(pending?.source, null);
    assert.equal(pending?.resolvedAt, null);
    const resolveUrl = `${url}/${pending.id}/resolve`;
    const responses = await Promise.all([a.post(resolveUrl, {}), b.post(resolveUrl, {})]);
    assert.deepEqual(responses.map((r) => r.status).toSorted(), [200, 409]);
    const resolved = (await a.get<Blocker[]>(url)).body.find((r) => r.id === pending.id);
    assert.ok(resolved?.resolvedAt);
    assert.equal(resolved.result, null);
    await a.delete(`/api/chats/${chat.id}`);
    assert.equal((await b.get<Blocker[]>(url)).body.find((r) => r.id === item.id)?.source, null);
  });
});
