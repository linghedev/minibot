/** 经网页接口和测试 Runner 检查候选隔离、失败重试和下次任务的背景。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Comparison, MessagePage } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("并排回答", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只把选中的回答带入后续对话", async () => {
    const app = await testDeps(t.db);
    const ws = await joinRunner(app.hub);
    await app.persist.settled();
    const web = testClient(app.http);
    await web.post("/api/setup", {
      name: "成员",
      email: "compare@example.com",
      password: "correct horse",
    });
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const [first] = (await web.get<Bot[]>("/api/bots")).body;
    const add = async (name: string) =>
      (await web.post<Bot>("/api/bots", { name, machineId: "m1", prompt: "" })).body;
    const second = await add("编辑"),
      third = await add("校对");
    const path = "/api/chats/" + first!.chatId;
    const compare = path + "/comparison";
    const jobs = () => ws.sent.filter((m) => m.type === "job");
    const start = {
      action: "start",
      question: "怎么安排试点",
      botIds: [first!.id, second.id, third.id],
    };
    for (const botIds of [[first!.id], [first!.id, first!.id], [...start.botIds, "extra"]])
      assert.equal((await web.post(compare, { ...start, botIds })).status, 400);
    const result = await web.post<Comparison>(compare, start);
    assert.equal(result.status, 200, JSON.stringify(result.body));
    const { id } = result.body;
    assert.deepEqual(
      result.body.answers.map((a) => a.status),
      ["running", "running", "running"],
    );
    const latest = async () => (await web.get<Comparison>(compare)).body;
    const wait = async (n: number) => {
      for (let i = 0; i < 1000 && jobs().length < n; i++)
        await new Promise((resolve) => setTimeout(resolve, 10));
      assert.equal(jobs().length, n);
    };
    await wait(3);
    assert.equal(new Set(jobs().map((j) => j.sessionId)).size, 3);
    assert.ok(
      jobs().every(
        (j) => j.prompt === start.question && j.answerOnly && j.sessionId !== first!.chatId,
      ),
    );
    const finish = (botId: string, text?: string) => {
      const { jobId } = jobs().findLast((j) => j.bot.id === botId);
      if (text) ws.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text } });
      ws.receive({
        type: "done",
        jobId,
        seq: text ? 2 : 1,
        status: text ? "succeeded" : "failed",
        ...(!text && { error: "测试超时" }),
      });
    };
    finish(second.id);
    finish(first!.id, "先找五位用户");
    finish(third.id, "全面铺开");
    assert.equal((await latest()).answers[1]?.error, "测试超时");
    const submit = (action: string, botId: string) => web.post(compare, { action, id, botId });
    assert.equal((await submit("choose", second.id)).status, 409);
    assert.equal((await submit("retry", third.id)).status, 409);
    assert.equal((await submit("retry", second.id)).status, 200);
    await wait(4);
    assert.equal(jobs().at(-1).bot.id, second.id);
    finish(second.id, "按地区划分");
    assert.equal((await latest()).answers[0]?.text, "先找五位用户");
    const page = async () => (await web.get<MessagePage>(path + "/messages")).body.messages;
    assert.equal((await page()).length, 0);
    assert.equal((await submit("choose", first!.id)).status, 200);
    assert.equal((await submit("choose", third.id)).status, 409);
    assert.deepEqual(
      (await page()).map((m) => m.parts[0]),
      [
        { kind: "text", text: start.question },
        { kind: "text", text: "先找五位用户" },
      ],
    );
    await web.post(path + "/messages", { text: "下一步呢" });
    await wait(5);
    const prompt = jobs().at(-1).prompt;
    assert.match(prompt, /怎么安排试点/);
    assert.match(prompt, /先找五位用户/);
    assert.doesNotMatch(prompt, /全面铺开|按地区划分/);
    finish(first!.id, "联系用户");
    await app.runs.settled();

    const botIds = [second.id, third.id];
    const group = (await web.post<Chat>("/api/chats", { name: "试点组", memberBotIds: botIds }))
      .body;
    const groupPath = "/api/chats/" + group.id + "/comparison";
    assert.equal((await web.post(groupPath, start)).status, 400);
    const pair = await web.post<Comparison>(groupPath, { ...start, botIds });
    assert.equal(pair.status, 200);
    await wait(7);
    finish(second.id, "先定试点目标");
    finish(third.id, "全员参加");
    assert.equal(
      (await web.post(groupPath, { action: "choose", id: pair.body.id, botId: second.id })).status,
      200,
    );
    assert.equal((await latest()).chosen, first!.id);
  });
});
