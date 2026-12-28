import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Invite, Message, Nudge, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("成员催办", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("消息定位、双方通知、处理与取消只对参与人开放", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http);
    const path = "/api/nudges";
    assert.equal((await a.get(path)).status, 401);
    const password = "test password";
    const sender = (
      await a.post<SignedIn>("/api/setup", { name: "小林", email: "lin@example.com", password })
    ).body.member;
    async function join(name: string) {
      const invite = (await a.post<Invite>("/api/invites")).body;
      const web = testClient(deps.http);
      const member = (
        await web.post<SignedIn>(`/api/invites/${invite.token}/accept`, {
          name,
          email: name + "@example.com",
          password,
        })
      ).body.member;
      return { web, member };
    }
    const b = await join("lee"),
      c = await join("wu");
    const chat = (await a.post<Chat>("/api/chats", { name: "项目" })).body;
    const message = (await a.post<Message>(`/api/chats/${chat.id}/messages`, { text: "请确认" }))
      .body;
    const events = [sender, b.member, c.member].map((member) => {
      const socket = new FakeSocket();
      const received: unknown[] = [];
      deps.events.attach(socket.asWebSocket(), { sessionId: member.id, member });
      socket.send = (text) => void received.push(JSON.parse(text));
      return received;
    });
    const body = { recipientId: b.member.id, note: "  确认时间 ", remindAt: Date.now() + 60000 };
    for (const [change, error] of [
      [{ note: " " }, "请填写催办说明"],
      [{ recipientId: sender.id }, "请选择其他成员"],
      [{ remindAt: 1 }, "请选择将来的提醒时间"],
      [{ messageId: "missing" }, "负责人或原消息不存在"],
    ] as const) {
      assert.deepEqual((await a.post(path, { ...body, ...change })).body, { error });
    }
    assert.equal((await a.post(path, { ...body, messageId: message.id })).status, 200);
    const event = { type: "changed", resource: "nudges" };
    assert.deepEqual(events, [[event], [event], []]);
    const [item] = (await b.web.get<Nudge[]>(path)).body;
    assert.ok(item);
    assert.deepEqual(item.source, { chatId: chat.id, botId: null, messageId: message.id });
    assert.equal(item.note, "确认时间");
    assert.deepEqual((await c.web.get(path)).body, []);
    const url = path + "/" + item.id;
    assert.equal((await a.post(url + "/handle")).status, 404);
    assert.equal((await b.web.delete(url)).status, 404);
    assert.equal((await c.web.delete(url)).status, 404);
    assert.equal((await b.web.post(url + "/handle")).status, 200);
    assert.ok((await a.get<Nudge[]>(path)).body[0]?.handledAt);
    assert.equal((await a.delete(url)).status, 404);
    await a.post(path, body);
    const direct = (await a.get<Nudge[]>(path)).body[0]!;
    assert.equal(direct.source, null);
    assert.equal((await a.delete(path + "/" + direct.id)).status, 200);
    assert.deepEqual(
      (await b.web.get<Nudge[]>(path)).body.map((n) => n.id),
      [item.id],
    );
  });
});
