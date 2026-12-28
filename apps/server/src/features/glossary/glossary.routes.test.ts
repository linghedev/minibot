import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Term } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("团队术语表", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();
  test("成员确认后，只有命中的术语进入下发任务，改名和删除即时生效", async () => {
    const deps = await testDeps(database.db);
    const web = testClient(deps.http);
    const path = "/api/glossary";
    assert.equal((await web.get(path)).status, 401);
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", {
      name: "测试",
      email: "test@example.com",
      password: "correct horse",
    });
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body;
    const input = {
      name: "miniBot",
      definition: "团队助手平台",
      category: "产品",
      aliases: ["MB"],
      avoided: ["小机器人"],
    };
    assert.equal((await web.post(path, { ...input, definition: " " })).status, 400);
    const term = (await web.post<Term>(path, input)).body;
    assert.deepEqual((await web.get(path)).body, [{ ...input, id: term.id }]);
    assert.equal((await web.post(path, { ...input, name: "MINIBOT" })).status, 409);
    await web.post(path, { ...input, name: "无关术语", aliases: [], avoided: [] });
    assert.equal(await deps.glossary.context("COMBO"), "");
    assert.match(await deps.glossary.context("介绍mb功能"), /miniBot/);
    await web.post(`/api/chats/${bot!.chatId}/messages`, { text: "介绍小机器人" });
    const job = runner.sent.findLast((m) => m.type === "job");
    assert.match(job.prompt, /miniBot/);
    assert.match(job.prompt, /团队助手平台/);
    assert.doesNotMatch(job.prompt, /无关术语/);
    const url = path + "/" + term.id;
    assert.equal((await web.patch(url, { ...input, name: "新名称" })).status, 200);
    assert.match(await deps.glossary.context("小机器人"), /新名称/);
    await web.delete(url);
    assert.equal(await deps.glossary.context("小机器人"), "");
    assert.equal((await web.patch(url, input)).status, 404);
  });
});
