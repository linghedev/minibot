import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Invite, Message, ReminderList } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("个人消息提醒", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("到期仍可查看，改期和取消只影响自己，删群清理提醒", async (context) => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    const list = async (client: typeof a) =>
      (await client.get<ReminderList>("/api/reminders")).body;
    assert.equal((await a.get("/api/reminders")).status, 401);
    await a.post("/api/setup", {
      name: "小李",
      email: "li@example.com",
      password: "correct horse",
    });
    const invite = (await a.post<Invite>("/api/invites")).body;
    await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "wang@example.com",
      password: "battery staple",
    });
    const chat = (await a.post<Chat>("/api/chats", { name: "值班" })).body;
    const message = (await b.post<Message>(`/api/chats/${chat.id}/messages`, { text: "核对版本" }))
      .body;
    const path = "/api/reminders/" + message.id;
    const dueAt = Date.now() + 60000;
    assert.equal((await a.put(path, { dueAt: 1 })).status, 400);
    assert.equal((await a.put("/api/reminders/missing", { dueAt })).status, 404);
    assert.equal((await a.put(path, { dueAt, userId: "other" })).status, 200);
    assert.deepEqual((await list(b)).items, []);
    await b.delete(path);
    assert.deepEqual((await list(a)).items, [
      { messageId: message.id, chatId: chat.id, botId: null, preview: "核对版本", dueAt },
    ]);
    await b.put(path, { dueAt });
    const next = dueAt + 60000;
    await a.put(path, { dueAt: next });
    context.mock.timers.enable({ apis: ["Date"], now: next });
    const after = await list(a);
    assert.ok(after.now >= next);
    assert.deepEqual(
      after.items.map((item) => item.dueAt),
      [next],
    );
    await a.delete(path);
    assert.deepEqual((await list(a)).items, []);
    assert.equal((await list(b)).items[0]?.dueAt, dueAt);
    await a.delete("/api/chats/" + chat.id);
    assert.deepEqual((await list(b)).items, []);
  });
});
