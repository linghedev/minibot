import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, MessagePage, ScheduledMessage } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("定时发送", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("改期、取消和重复扫描只投递一次，失败保留原因", async () => {
    const app = await testDeps(t.db);
    await joinRunner(app.hub);
    await app.persist.settled();
    const web = testClient(app.http);
    const list = "/api/scheduled-messages";
    assert.equal((await web.get(list)).status, 401);
    await web.post("/api/setup", {
      name: "小王",
      email: "wang@example.com",
      password: "correct horse",
    });
    const chat = (await web.post<Chat>("/api/chats", { name: "上线" })).body;
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const at = Date.now() + 60000;
    const schedule = (id: string, text: string, sendAt = at) =>
      web.post(`/api/chats/${id}/scheduled-messages`, { body: { text }, sendAt });
    const items = async () => (await web.get<ScheduledMessage[]>(list)).body;
    const messages = async (id: string) =>
      (await web.get<MessagePage>(`/api/chats/${id}/messages`)).body.messages;
    assert.equal((await schedule(chat.id, "过期", 0)).status, 400);
    assert.equal((await schedule(chat.id, "稍后")).status, 200);
    const [first] = await items();
    assert.deepEqual(await app.scheduled.list("另一位成员"), []);
    await assert.rejects(app.scheduled.change("另一位成员", first!.id));
    assert.equal((await web.patch(list + "/" + first!.id, { sendAt: at + 1000 })).status, 200);
    await schedule(chat.id, "取消");
    assert.equal((await web.delete(list + "/" + (await items())[0]!.id)).status, 200);
    await app.scheduled.deliver(new Date(at));
    assert.equal((await messages(chat.id)).length, 0);
    await schedule(bot.chatId, "早上好");
    await Promise.all([1, 2].map(() => app.scheduled.deliver(new Date(at + 1000))));
    assert.deepEqual(
      (await messages(chat.id)).map((m) => m.parts),
      [[{ kind: "text", text: "稍后" }]],
    );
    assert.deepEqual((await messages(bot.chatId))[0]?.parts, [{ kind: "text", text: "早上好" }]);
    assert.deepEqual(await items(), []);
    assert.equal((await web.delete(list + "/" + first!.id)).status, 404);
    await schedule(chat.id, "目标已删除");
    await web.delete("/api/chats/" + chat.id);
    await app.scheduled.deliver(new Date(at));
    assert.equal((await items())[0]?.failure, "没有这个对话");
  });
});
