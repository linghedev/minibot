/** 经成员接口验证草稿不入库，保存内容以成员的修改为准。 */
import { compileDoc } from "@minibot/doc";
import { quotation } from "@minibot/doc/examples";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { DELIVER_PATH } from "@minibot/protocol";
import { joinRunner } from "#testing/runner.ts";
import type { Bot, WeeklyDraft, WeeklyReport, Chat, Message } from "@minibot/protocol/api";
import { testClient } from "#testing/client.ts";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队周报", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("按团队日期读取对话，确认后才能回看", async () => {
    const { http, hub, persist } = await testDeps(t.db);
    const web = testClient(http);
    assert.equal((await web.get("/api/weekly")).status, 401);
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "correct horse",
    });
    await web.patch("/api/settings", { timezone: "UTC" });
    const chat = (await web.post<Chat>("/api/chats", { name: "发布组" })).body;
    const msg = (
      await web.post<Message>(`/api/chats/${chat.id}/messages`, {
        text: "已完成登录页。决定采用新配色。测试还没完成。下周发布。",
      })
    ).body;
    const today = new Date().toISOString().slice(0, 10);
    const draft = async (start: string) => web.post<WeeklyDraft>("/api/weekly/draft", { start });
    assert.equal((await draft("2026-02-30")).status, 400);
    assert.deepEqual(
      (await draft(new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10))).body.items,
      [],
    );
    const { body } = await draft(today);
    assert.deepEqual(
      body.items.map((i) => i.section),
      ["本周完成", "本周决策", "进行中与逾期", "下周跟进", "下周跟进"],
    );
    assert.deepEqual(body.items[0]?.source, { kind: "chat", id: chat.id, message: msg.id });
    assert.deepEqual((await web.get("/api/weekly")).body, []);
    assert.equal((await web.post("/api/weekly", { start: today, items: [] })).status, 400);
    const edited: WeeklyDraft = {
      start: today,
      items: [body.items[1]!, { section: "下周跟进", text: "周三找小林复核" }],
    };
    const saved = (await web.post<WeeklyReport>("/api/weekly", edited)).body;
    assert.equal(saved.author, "小林");
    assert.deepEqual(saved.items, edited.items);
    assert.deepEqual((await web.get("/api/weekly/" + saved.id)).body, saved);
    assert.equal((await web.get<unknown[]>("/api/weekly")).body.length, 1);
    assert.equal((await web.get("/api/weekly/missing")).status, 404);
    const teammate = testClient(http);
    const invite = await web.post<{ token: string }>("/api/invites");
    await teammate.post("/api/invites/" + invite.body.token + "/accept", {
      name: "小王",
      email: "wang@example.com",
      password: "another horse",
    });
    assert.deepEqual((await teammate.get("/api/weekly/" + saved.id)).body, saved);
    const imported = await teammate.post<{ id: string }>("/api/docs/import", {
      snapshot: compileDoc(quotation),
    });
    assert.equal(imported.status, 200);
    const next = await draft(today);
    const entry = next.body.items.find((item) => item.source?.kind === "doc");
    assert.deepEqual(entry?.source, { kind: "doc", id: imported.body.id });
    assert.ok(entry?.text.includes(quotation.title));
    assert.deepEqual((await teammate.get("/api/weekly/" + saved.id)).body, saved);

    const runner = await joinRunner(hub);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    await persist.settled();
    const bot = (
      await web.post<Bot>("/api/bots", { machineId: "m1", name: "发布助手", prompt: "" })
    ).body;
    await web.post("/api/chats/" + bot.chatId + "/messages", { text: "交付说明" });
    const job = runner.sent.find((m) => m.type === "job");
    const result = await http.request(DELIVER_PATH, {
      method: "POST",
      headers: {
        authorization: "Bearer " + job.token,
        "x-tool-call-id": "weekly",
        "x-file-name": "release.md",
      },
      body: "发布说明",
    });
    assert.equal(result.status, 200);
    const file = (await draft(today)).body.items.find((item) => item.source?.kind === "file");
    assert.equal(file?.text, "交付 release.md");
    assert.ok(file?.source);
    assert.equal((await teammate.get("/api/files/" + file.source.id)).status, 200);
    runner.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await persist.settled();
  });
});
