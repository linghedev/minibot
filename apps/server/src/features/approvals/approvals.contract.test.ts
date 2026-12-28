import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Invite, Message, SignedIn, TeamApproval } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { FakeSocket } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队审批", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只有双方可见，只有指定成员能决定一次，删除群聊保留意见", async () => {
    const { http, events } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http),
      c = testClient(http);
    const url = "/api/approvals";
    assert.equal((await a.get(url)).status, 401);
    const me = (await a.post<SignedIn>("/api/setup", account("alice"))).body.member;
    async function join(client: typeof a, name: string) {
      const { token } = (await a.post<Invite>("/api/invites")).body;
      return (await client.post<SignedIn>("/api/invites/" + token + "/accept", account(name))).body
        .member;
    }
    const reviewer = await join(b, "bob");
    const other = await join(c, "eve");
    const body = { title: " 发布 ", description: "版本说明", approverId: reviewer.id };
    for (const [changes, error] of [
      [{ title: " " }, "请填写事项"],
      [{ approverId: me.id }, "请选择其他成员审批"],
      [{ approverId: "gone" }, "成员不存在"],
      [{ messageId: "gone" }, "原消息不存在"],
    ] as const) {
      assert.deepEqual((await a.post(url, { ...body, ...changes })).body, { error });
    }
    const chat = (await a.post<Chat>("/api/chats", { name: "发布讨论" })).body;
    const message = await a.post<Message>("/api/chats/" + chat.id + "/messages", {
      text: "请确认版本",
    });
    assert.equal(message.status, 200);
    const sockets = [me, reviewer, other].map((member) => {
      const socket = new FakeSocket();
      events.attach(socket.asWebSocket(), { sessionId: member.id, member });
      return socket;
    });
    assert.equal((await a.post(url, { ...body, messageId: message.body.id })).status, 200);
    const changed = { type: "changed", resource: "approvals" };
    assert.deepEqual(
      sockets.map((socket) => socket.sent),
      [[changed], [changed], []],
    );
    const list = async (client: typeof a) => (await client.get<TeamApproval[]>(url)).body;
    const [item] = await list(b);
    assert.ok(item);
    assert.equal(item.title, "发布");
    assert.equal(item.status, "pending");
    assert.deepEqual(item.source, { chatId: chat.id, messageId: message.body.id });
    assert.deepEqual(await list(c), []);
    const path = url + "/" + item.id + "/decision";
    const decision = { status: "approved", opinion: " 可以发布 " };
    for (const client of [a, c]) assert.equal((await client.post(path, decision)).status, 404);
    assert.equal((await b.post(path, { status: "pending" })).status, 400);
    const results = await Promise.all([b.post(path, decision), b.post(path, decision)]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    assert.deepEqual(
      sockets.map((socket) => socket.sent),
      [[changed, changed], [changed, changed], []],
    );
    assert.equal((await a.delete("/api/chats/" + chat.id)).status, 200);
    const [done] = await list(a);
    assert.equal(done?.status, "approved");
    assert.equal(done?.opinion, "可以发布");
    assert.equal(done?.source, undefined);
    await a.post(url, body);
    const pending = (await list(b)).find((row) => row.status === "pending")!;
    assert.equal(
      (
        await b.post(url + "/" + pending.id + "/decision", {
          status: "rejected",
          opinion: "缺报价",
        })
      ).status,
      200,
    );
    assert.equal((await list(a)).find((row) => row.status === "rejected")?.opinion, "缺报价");
  });
});

const account = (name: string) => ({
  name,
  email: name + "@example.com",
  password: "correct horse",
});
