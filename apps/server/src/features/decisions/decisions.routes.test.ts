import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Decision, DecisionDraft, Message } from "@minibot/protocol/api";
import { settings } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("团队决策", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("草稿不入库，推翻保留来源，下一次任务只收到有效结论", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    const url = "/api/decisions";
    assert.equal((await web.get(url)).status, 401);
    await web.post("/api/setup", {
      name: "小周",
      email: "zhou@example.org",
      password: "correct horse",
    });
    const chat = (await web.post<Chat>("/api/chats", { name: "官网" })).body;
    const send = async (text: string) =>
      (await web.post<Message>("/api/chats/" + chat.id + "/messages", { text })).body;
    await send("理由：降低成本。https://example.org/rfc");
    const msg = await send("结论：官网静态构建。拍板人：小刘");
    const draft = (await web.get<DecisionDraft>(url + "/draft/" + msg.id)).body;
    assert.equal(draft.reason, "降低成本");
    assert.equal(draft.maker, "小刘");
    assert.deepEqual(draft.links, ["https://example.org/rfc"]);
    const list = async () => (await web.get<Decision[]>(url)).body;
    assert.deepEqual(await list(), []);
    assert.equal((await web.post(url, { ...draft, links: ["javascript:void(0)"] })).status, 400);
    assert.equal((await web.post(url, draft)).status, 200);
    const first = (await list())[0]!;
    assert.equal(first.source, "/chats/" + chat.id + "?message=" + msg.id);
    assert.equal(first.confirmedBy, "小周");
    const next = await send("结论：官网改用动态渲染。理由：实时库存");
    const draft2 = (await web.get<DecisionDraft>(url + "/draft/" + next.id)).body;
    assert.deepEqual(draft2.links, []);
    assert.equal(draft2.maker, "小周");
    assert.equal((await web.post(url, draft2)).status, 200);
    const second = (await list())[0]!;
    const replace = (id: string, replacedBy: string) =>
      web.post(url + "/" + id + "/replace", { replacedBy });
    assert.equal((await replace(first.id, first.id)).status, 409);
    assert.equal((await replace(first.id, second.id)).status, 200);
    assert.equal((await replace(second.id, first.id)).status, 409);
    assert.equal((await list())[1]?.replacedBy, second.id);
    assert.equal(await deps.decisions.context("火星探测"), "");
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    await web.post("/api/chats/" + bot.chatId + "/messages", { text: "官网怎么构建？" });
    const job = runner.sent.find((m) => m.type === "job");
    assert.ok(job?.decisions?.includes("动态渲染"));
    assert.ok(job.decisions.includes(next.id));
    assert.ok(!job.decisions.includes("静态构建"));
  });
});
