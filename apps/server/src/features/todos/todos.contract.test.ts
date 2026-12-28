/** 通过网页接口建卡、移动和派发，核对卡片定位到的实际回复。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Member, Todo, MessagePage } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("团队看板", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("派发失败保留原负责人，启动后关联回复和来源", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const host = await joinRunner(deps.hub);
    assert.equal((await web.get("/api/todos")).status, 401);
    await web.post("/api/setup", {
      name: "小明",
      email: "board@example.com",
      password: "correct horse",
    });
    const member = (await web.get<Member[]>("/api/members")).body[0]!;
    const group = (await web.post<Chat>("/api/chats", { name: "开发" })).body;
    const input = {
      title: "写发布说明",
      description: "整理本周变更",
      project: "网站",
      due: "2026-12-28",
      owner: { kind: "member", id: member.id },
      sourceId: group.id,
      status: "open",
    };
    assert.equal((await web.post("/api/todos", { ...input, due: "2026-02-30" })).status, 400);
    const card = (await web.post<Todo>("/api/todos", input)).body;
    assert.equal(card.title, input.title);
    const path = "/api/todos/" + card.id;
    assert.equal((await web.patch(path, { status: "other" })).status, 400);
    assert.deepEqual((await web.patch(path, { status: "done" })).body, { ...card, status: "done" });
    assert.deepEqual((await web.put(path, input)).body, card);
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const send = () => web.post<Todo>(path + "/dispatch", { botId: bot.id });
    assert.equal((await send()).status, 409);
    assert.deepEqual((await web.get("/api/todos")).body, [card]);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const result = await send();
    assert.equal(result.status, 200);
    assert.equal(result.body.status, "doing");
    assert.deepEqual(result.body.owner, { kind: "bot", id: bot.id });
    assert.equal(result.body.sourceId, group.id);
    assert.equal(result.body.resultBotId, bot.id);
    const job = host.sent.find((m) => m.type === "job");
    assert.ok(job);
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: 1,
      event: { kind: "text", text: "已整理" },
    });
    host.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
    await deps.runs.settled();
    const page = (await web.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body;
    assert.deepEqual(page.messages.find((m) => m.id === result.body.messageId)?.parts, [
      { kind: "text", text: "已整理" },
    ]);
  });
});
