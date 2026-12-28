import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Message, ChatTaskTodo } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { joinRunner } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队待办", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("批量保存、手动交付与独立执行回写", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const list = async () => (await web.get<ChatTaskTodo[]>("/api/chat-todos")).body;
    assert.equal((await web.get("/api/chat-todos")).status, 401);
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", {
      name: "小李",
      email: "li@example.com",
      password: "correct horse",
    });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const message = (
      await web.post<Message>("/api/chats/" + bot.chatId + "/messages", { text: "写文档；发版" })
    ).body;
    const draft = { title: "写文档", due: "2026-12-30", ownerId: null, messageId: message.id };
    assert.equal(
      (await web.post("/api/chat-todos", { items: [draft, { ...draft, messageId: "gone" }] }))
        .status,
      404,
    );
    assert.deepEqual(await list(), []);
    assert.equal(
      (await web.post("/api/chat-todos", { items: [draft, { ...draft, title: "发版" }] })).status,
      200,
    );
    const items = await list();
    assert.equal(items.length, 2);
    const first = items[0]!;
    assert.equal(first.sourceBotId, bot.id);
    const path = "/api/chat-todos/" + first.id;
    const edit = { ...first, status: "done", link: "https://example.com/pr/2" };
    assert.equal((await web.patch(path, { ...edit, link: "javascript:alert(1)" })).status, 400);
    assert.equal((await web.patch(path, edit)).status, 200);
    assert.equal((await list()).find((i) => i.id === first.id)?.link, edit.link);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const other = items[1]!;
    const execute = () => web.post("/api/chat-todos/" + other.id + "/execute", { botId: bot.id });
    assert.equal((await execute()).status, 200);
    assert.equal((await execute()).status, 409);
    const job = runner.sent.filter((m) => m.type === "job").at(-1)!;
    runner.receive({
      type: "event",
      jobId: job.jobId,
      seq: 1,
      event: { kind: "text", text: "已交付" },
    });
    runner.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
    await deps.runs.settled();
    const done = (await list()).find((i) => i.id === other.id)!;
    assert.equal(done.status, "done");
    assert.equal(done.result, "已交付");
    assert.ok(done.replyId);
    assert.equal((await execute()).status, 409);
    await web.patch("/api/chat-todos/" + other.id, { ...other, status: "doing" });
    assert.equal((await execute()).status, 200);
    const retry = runner.sent.filter((m) => m.type === "job").at(-1)!;
    runner.receive({
      type: "done",
      jobId: retry.jobId,
      seq: 1,
      status: "failed",
      error: "缺少资料",
    });
    await deps.runs.settled();
    const failed = (await list()).find((i) => i.id === other.id)!;
    assert.equal(failed.status, "pending");
    assert.match(failed.result ?? "", /缺少资料/);
  });
});
