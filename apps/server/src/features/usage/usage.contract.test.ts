/**
 * 用真实 HTTP 装配、假 runner 与本地模型核对团队用量。接话判断通过群消息触发，
 * Bot 任务经转发接口产生用量，避免测试自行写入统计结果。
 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { fauxAssistantMessage, fauxProvider } from "@earendil-works/pi-ai";
import type { Job } from "@minibot/protocol";
import type { Bot, Briefing, Chat, UsageReport } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { runs } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner, type FakeSocket } from "#testing/runner.ts";

const counts = { input: 80, output: 3, cacheRead: 12, cacheWrite: 8 };
const faux = fauxProvider({ provider: "usage-api", models: [{ id: "mini" }] });

describe("用量接口", { skip: skipWithoutDatabase }, () => {
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let bot: Bot;
  let choices = "[]";

  // 先等群消息和机器离线的最后一次写入，再由 useTestDatabase 关闭连接。
  after(async () => {
    await deps?.runs.closeGroups();
    host?.close();
    deps?.routines.stop();
    await deps?.runs.settled();
    await deps?.persist.settled();
  });
  const t = useTestDatabase();

  before(async () => {
    deps = await testDeps(t.db, { selectText: async () => ({ text: choices, usage: counts }) });
    deps.models.registerNativeProvider(faux.provider);
    web = testClient(deps.http);
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    assert.equal(
      (
        await web.post("/api/setup", {
          name: "小林",
          email: "lin@example.com",
          password: "correct horse",
        })
      ).status,
      200,
    );
    assert.equal(
      (
        await web.patch("/api/settings", {
          timezone: "Asia/Shanghai",
          defaultModel: "usage-api/mini",
        })
      ).status,
      200,
    );
    bot = (await web.post<Bot>("/api/bots", { name: "小周", machineId: "m1" })).body;
    assert.ok(bot.id);
  });

  const alerts = async () => (await web.get<Briefing>("/api/briefing")).body.usageAlerts;

  async function report(query = "") {
    const response = await web.get<UsageReport>("/api/usage" + query);
    assert.equal(response.status, 200);
    return response.body;
  }

  async function waitForGroup(ready: (data: UsageReport) => boolean) {
    const deadline = Date.now() + 5000;
    let current = await report();
    while (!ready(current)) {
      assert.ok(Date.now() < deadline, "等待接话判断和任务派发超时");
      await new Promise((resolve) => setTimeout(resolve, 10));
      current = await report();
    }
    return current;
  }

  async function finish(job: Job, text: string) {
    const res = await deps.http.request("/api/stream", {
      method: "POST",
      headers: { authorization: "Bearer " + job.token },
      body: JSON.stringify({
        model: job.model,
        context: { messages: [{ role: "user", content: text, timestamp: Date.now() }] },
      }),
    });
    assert.equal(res.status, 200);
    assert.match(await res.text(), /"type":"done"/);
    host.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await deps.runs.settled();
    const [run] = await t.db.select().from(runs).where(eq(runs.id, job.jobId));
    assert.ok(run && run.status === "succeeded" && run.outputTokens > 0);
    return run;
  }

  test("读写都要求登录，参数校验先于 Bot 存在性检查", async () => {
    const anonymous = testClient(deps.http);
    for (const res of [
      await anonymous.get("/api/usage"),
      await anonymous.put("/api/usage/reminder", {}),
    ]) {
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    }
    const bad = await web.get("/api/usage?period=year&botId=missing");
    assert.deepEqual([bad.status, bad.body], [400, { error: "请选择今天、本周或本月" }]);
    assert.equal((await web.get("/api/usage?botId=")).status, 400);
    assert.equal((await web.get("/api/usage?botId=missing")).status, 404);
    for (const monthlyTokens of [0, -1, 0.5, "8", Number.MAX_SAFE_INTEGER + 1]) {
      const res = await web.put("/api/usage/reminder", { botId: "missing", monthlyTokens });
      assert.deepEqual([res.status, res.body], [400, { error: "每月提醒的 token 数要填正整数" }]);
    }
    assert.equal(
      (await web.put("/api/usage/reminder", { botId: "missing", monthlyTokens: 1 })).status,
      404,
    );
  });

  test("自动接话返回空名单，消息重放也只统计一次，不向网页泄露群消息", async () => {
    const group = await web.post<Chat>("/api/chats", { name: "活动筹备", autoReply: true });
    assert.equal(group.status, 200);
    const path = `/api/chats/${group.body.id}/messages`;
    const input = { text: "活动筹备同事之间的讨论", clientMessageId: randomUUID() };
    const initial = await report();
    for (let i = 0; i < 2; i++) assert.equal((await web.post(path, input)).status, 200);
    const current = await waitForGroup(
      (data) => data.selection.selections > initial.selection.selections,
    );
    assert.equal(current.period, "month");
    assert.equal(current.timezone, "Asia/Shanghai");
    assert.equal(current.total.runs, initial.total.runs);
    assert.equal(current.total.selections, initial.total.selections + 1);
    assert.deepEqual(current.selection, { ...counts, selections: 1, runs: 0, uncovered: 1 });
    assert.equal(current.models.find((m) => m.id === "usage-api/mini")?.selections, 1);
    assert.ok(!JSON.stringify(current).includes(input.text));
    assert.equal((await report("?botId=" + bot.id)).total.selections, 0);
  });

  test("每月提醒默认关闭，达到后仍可执行并累计下一次的真实用量", async () => {
    const query = "?botId=" + bot.id;
    assert.equal(await alerts(), undefined);
    assert.deepEqual((await report(query)).reminders, []);
    const set = (monthlyTokens: number | null) =>
      web.put("/api/usage/reminder", { botId: bot.id, monthlyTokens });
    assert.equal((await set(5_000_000_000)).status, 200);
    assert.deepEqual((await report(query)).reminders, [
      { botId: bot.id, monthlyTokens: 5_000_000_000 },
    ]);
    assert.equal((await set(1)).status, 200);
    assert.deepEqual((await report()).reminders, [{ botId: bot.id, monthlyTokens: 1 }]);
    assert.deepEqual((await report(query + "&period=week")).reminders, []);
    faux.setResponses([fauxAssistantMessage("收到"), fauxAssistantMessage("已处理")]);
    const seen = new Set<string>();
    const expected = { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 };
    for (const text of ["整理进度", "补上截止日期"]) {
      assert.equal((await web.post(`/api/chats/${bot.chatId}/messages`, { text })).status, 200);
      const job: Job | undefined = host.sent.find(
        (m) => m.type === "job" && m.bot.id === bot.id && !seen.has(m.jobId),
      );
      assert.ok(job);
      seen.add(job.jobId);
      const run = await finish(job, text);
      expected.input += run.inputTokens;
      expected.output += run.outputTokens;
      expected.cacheRead += run.cacheReadTokens;
      expected.cacheWrite += run.cacheWriteTokens;
      const { total } = await report(query);
      assert.deepEqual(total, {
        ...expected,
        runs: seen.size,
        selections: 0,
        uncovered: seen.size,
      });
      assert.ok(total.cacheWrite > 0);
      assert.deepEqual(await alerts(), [
        {
          botId: bot.id,
          monthlyTokens: 1,
          used: expected.input + expected.output + expected.cacheRead + expected.cacheWrite,
        },
      ]);
    }
    assert.equal((await set(null)).status, 200);
    assert.equal(await alerts(), undefined);
    assert.deepEqual((await report(query)).reminders, []);
  });

  test("一条群消息派给两个 Bot，团队计两次执行和一次判断，判断不分摊给 Bot", async (ctx) => {
    choices = "[1,2]";
    ctx.after(() => {
      choices = "[]";
    });
    const ids: string[] = [];
    for (const name of ["小齐", "小郑"])
      ids.push((await web.post<Bot>("/api/bots", { name, machineId: "m1" })).body.id);
    const group = await web.post<Chat>("/api/chats", {
      name: "报名",
      autoReply: true,
      memberBotIds: ids,
    });
    assert.equal(group.status, 200);
    const text = "请核对报名表并起草通知";
    const initial = await report();
    const offset = host.sent.length;
    const jobs = () => host.sent.slice(offset).filter((item) => item.type === "job");
    assert.equal((await web.post(`/api/chats/${group.body.id}/messages`, { text })).status, 200);
    await waitForGroup(() => jobs().length >= 2);
    assert.deepEqual(
      jobs()
        .map((job) => job.bot.id)
        .toSorted(),
      ids.toSorted(),
    );
    faux.setResponses([fauxAssistantMessage("已核对"), fauxAssistantMessage("已起草")]);
    let output = 0;
    for (const job of jobs()) {
      const run = await finish(job, text);
      output += run.outputTokens;
      const { total } = await report("?botId=" + job.bot.id);
      assert.equal(total.runs, 1);
      assert.equal(total.selections, 0);
      assert.equal(total.output, run.outputTokens);
    }
    const current = await report();
    assert.equal(current.total.runs, initial.total.runs + 2);
    assert.equal(current.total.selections, initial.total.selections + 1);
    assert.equal(current.total.output, initial.total.output + counts.output + output);
    assert.equal(current.selection.output, initial.selection.output + counts.output);
    assert.equal(
      current.models.find((m) => m.id === "usage-api/mini")?.output,
      current.total.output,
    );
  });

  test("删群再删 Bot 后同一执行只计一次，单聊和群聊的用量与费用均保留", async () => {
    const temporary = await web.post<Bot>("/api/bots", { name: "已结项的同事", machineId: "m1" });
    const { id, chatId } = temporary.body;
    const group = await web.post<Chat>("/api/chats", { name: "短期讨论", memberBotIds: [id] });
    const target = "/api/bots/" + id;
    faux.setResponses([fauxAssistantMessage("已归档"), fauxAssistantMessage("已核对")]);
    for (const conversation of [chatId, group.body.id]) {
      const text = "@已结项的同事 帮忙核对";
      const offset = host.sent.length;
      assert.equal(
        (await web.post("/api/chats/" + conversation + "/messages", { text })).status,
        200,
      );
      const task = host.sent.slice(offset).find((m) => m.type === "job");
      assert.ok(task);
      await finish(task, text);
    }
    const original = await report();
    const own = await report("?botId=" + id);
    assert.equal(own.total.runs, 2);
    const { input, output, cacheRead, cacheWrite } = own.total;
    const used = input + output + cacheRead + cacheWrite;
    assert.equal(
      (await web.put("/api/usage/reminder", { botId: id, monthlyTokens: used + 1 })).status,
      200,
    );
    assert.equal(await alerts(), undefined);
    assert.equal(
      (await web.put("/api/usage/reminder", { botId: id, monthlyTokens: used })).status,
      200,
    );
    assert.deepEqual(await alerts(), [{ botId: id, monthlyTokens: used, used }]);
    assert.equal((await web.delete("/api/chats/" + group.body.id)).status, 200);
    assert.deepEqual(await alerts(), [{ botId: id, monthlyTokens: used, used }]);
    assert.deepEqual((await report()).total, original.total);
    assert.deepEqual((await report("?botId=" + id)).total, own.total);
    assert.equal((await web.delete(target)).status, 200);
    assert.equal(await alerts(), undefined);
    const archived = await report();
    assert.deepEqual(archived.total, original.total);
    assert.deepEqual(archived.models, original.models);
    assert.match(archived.bots.find((row) => row.id === id)!.name, /已删除的 Bot/);
    assert.ok(!JSON.stringify(archived).includes("已结项的同事"));
  });
});
