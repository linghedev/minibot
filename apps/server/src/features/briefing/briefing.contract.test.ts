/** 简报走实际 HTTP、工具、群聊名单和消息存储。用假 runner 结束任务，不连接模型或外部服务。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, afterEach, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Job, Result } from "@minibot/protocol";
import type { Bot, Briefing, Chat, Message, Routine, SignedIn } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { messages, runs } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { joinRunner, type FakeSocket } from "#testing/runner.ts";

describe("登录成员的简报和内部任务调用", { skip: skipWithoutDatabase }, () => {
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let host: FakeSocket;
  let bot: Bot;
  let memberId: string;
  let cookie: string;
  let clockTime: number | undefined;
  const timers = new Map<() => void, number>();
  after(async () => {
    deps?.routines.stop();
    await deps?.connections.close();
  });
  const t = useTestDatabase();

  before(async () => {
    deps = await testDeps(t.db, {
      clock: {
        now: () => clockTime ?? Date.now(),
        setTimer(fn, ms) {
          timers.set(fn, (clockTime ?? Date.now()) + ms);
          return () => timers.delete(fn);
        },
      },
    });
    host = await joinRunner(deps.hub);
    await deps.persist.settled();
    web = testClient(deps.http);
    const setup = await web.post<SignedIn>("/api/setup", {
      name: "小周",
      email: "briefing@example.test",
      password: "correct horse",
    });
    memberId = setup.body.member.id;
    cookie = setup.setCookie[0]!.split(";")[0]!;
    await web.patch("/api/settings", { defaultModel: "faux/m", timezone: "Asia/Shanghai" });
    bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
  });

  afterEach(async () => {
    if (!deps) return;
    clockTime = undefined;
    deps.hub.stopJobs(deps.hub.running().map((job) => job.id));
    await deps.runs.settled();
    await deps.routines.settled();
    await deps.persist.settled();
  });

  async function group() {
    const created = await web.post<Chat>("/api/chats", { name: "校对", leadBotId: bot.id });
    assert.equal(created.status, 200);
    return created.body.id;
  }

  function started(offset: number) {
    const job = host.sent.slice(offset).find((m): m is Job => m.type === "job");
    assert.ok(job);
    return job.jobId;
  }

  async function send(chatId: string) {
    const offset = host.sent.length;
    const reply = await web.post<Message>("/api/chats/" + chatId + "/messages", {
      text: "不应写入摘要的指令",
    });
    assert.equal(reply.status, 200);
    return { jobId: started(offset), inputId: reply.body.id };
  }

  async function finish(jobId: string, status: "succeeded" | "failed" | "partial" | "cancelled") {
    host.receive({
      type: "done",
      jobId,
      seq: 1,
      status,
      ...(status === "failed" && { error: "不应写入摘要的错误" }),
    });
    await deps.runs.settled();
    await deps.routines.settled();
  }

  async function tool(jobId: string, name = "team_brief", args: unknown = {}) {
    const callId = randomUUID();
    host.receive({ type: "call", jobId, callId, tool: name, args });
    const until = Date.now() + 4000;
    while (Date.now() < until) {
      const result = host.sent.find((m): m is Result => m.type === "result" && m.callId === callId);
      if (result) return result;
      await delay(5);
    }
    assert.fail("等待工具返回超时");
  }

  async function read(jobId: string) {
    const result = await tool(jobId);
    if (!result.ok) assert.fail(result.error);
    assert.doesNotMatch(result.content!, /不应写入摘要/);
    return result.content!;
  }

  async function list() {
    const res = await web.get<Briefing>("/api/briefing");
    assert.equal(res.status, 200);
    assert.equal(res.body.timezone, "Asia/Shanghai");
    assert.doesNotMatch(JSON.stringify(res.body), /不应写入摘要/);
    return res.body;
  }

  test("只用登录身份读取，禁止缓存", async () => {
    assert.equal((await deps.http.request("/api/briefing?memberId=" + memberId)).status, 401);
    const res = await deps.http.request("/api/briefing", { headers: { cookie } });
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("cache-control"), "private, no-store");
  });

  test("失败后重试沿用同一条回复，旧失败从统计和提醒一并消失", async () => {
    const chatId = await group();
    const { jobId } = await send(chatId);
    const active = (await list()).activity.find((item) => item.chatId === chatId)!;
    assert.equal(active.status, "running");
    await finish(jobId, "failed");
    const failed = await list();
    assert.equal(failed.pending.find((item) => item.chatId === chatId)?.id, active.messageId);
    const offset = host.sent.length;
    const retried = await web.post("/api/messages/" + active.messageId + "/retry", {
      runId: jobId,
    });
    assert.equal(retried.status, 200);
    assert.ok(!(await list()).pending.some((item) => item.chatId === chatId));
    await finish(started(offset), "succeeded");
    const done = await list();
    assert.deepEqual(
      done.activity.filter((item) => item.chatId === chatId).map((item) => item.status),
      ["succeeded"],
    );
    assert.ok(!done.pending.some((item) => item.chatId === chatId));
  });

  test("退出全员群、固定名单移除和 Bot 离群都立即缩小简报范围", async () => {
    const chatId = await group();
    const path = "/api/chats/" + chatId;
    await finish((await send(chatId)).jobId, "partial");
    const current = await send(bot.chatId);
    const entry = (await list()).pending.find((item) => item.chatId === chatId)!;
    assert.equal(entry.kind, "reply");
    assert.ok((await read(current.jobId)).includes(entry.id));
    assert.equal((await web.patch(path + "/membership", { joined: false })).status, 200);
    assert.ok(!(await list()).activity.some((item) => item.chatId === chatId));
    assert.ok(!(await read(current.jobId)).includes(entry.id));
    assert.equal((await web.patch(path, { memberUserIds: [memberId] })).status, 200);
    assert.ok((await list()).pending.some((item) => item.id === entry.id));
    assert.ok((await read(current.jobId)).includes(entry.id));
    assert.equal((await web.patch(path, { memberUserIds: [] })).status, 200);
    assert.ok(!(await list()).pending.some((item) => item.id === entry.id));
    assert.equal(
      (
        await web.patch(path, {
          memberUserIds: null,
          botScope: "selected",
          memberBotIds: [],
          leadBotId: null,
        })
      ).status,
      200,
    );
    assert.ok((await list()).pending.some((item) => item.id === entry.id));
    assert.ok(!(await read(current.jobId)).includes(entry.id));
    await finish(current.jobId, "succeeded");
  });

  test("等待凭证只提醒一次，卡片作废后消失，公开结果没有凭证详情", async () => {
    const { jobId } = await send(bot.chatId);
    const name = "briefing-secret";
    const created = await tool(jobId, "mcp", {
      action: "add",
      name,
      transport: {
        url: "https://example.invalid/mcp",
        headers: { Authorization: "Bearer ${secret:EXAMPLE}" },
      },
    });
    if (!created.ok) assert.fail(created.error);
    const cards = (await list()).pending.filter(
      (item) => item.kind === "credential" && item.name === name,
    );
    assert.equal(cards.length, 1);
    const content = await read(jobId);
    assert.doesNotMatch(content, /briefing-secret|example.invalid|EXAMPLE|Authorization/);
    assert.ok(content.includes(cards[0]!.messageId!));
    assert.equal((await tool(jobId, "mcp", { action: "remove", name })).ok, true);
    assert.ok(!(await list()).pending.some((item) => item.id === cards[0]!.id));
    await finish(jobId, "succeeded");
  });

  test("同一个成员的外部插话也不能借原任务读取；返回前还要复核群名单", async (context) => {
    const chatId = await group();
    const { jobId } = await send(chatId);
    const extra = await web.post<Message>("/api/chats/" + chatId + "/messages", {
      text: "成员补充",
    });
    assert.equal(extra.status, 200);
    await read(jobId);
    await t.db
      .update(messages)
      .set({
        source: { platform: "feishu", placeId: "outside", group: false, name: "同一账号" },
      })
      .where(eq(messages.id, extra.body.id));
    assert.equal((await tool(jobId)).ok, false);
    await finish(jobId, "cancelled");

    const next = await send(chatId);
    const connections = deps.connections.list;
    context.mock.method(deps.connections, "list", async () => {
      const result = await connections();
      const left = await web.patch("/api/chats/" + chatId + "/membership", { joined: false });
      assert.equal(left.status, 200);
      return result;
    });
    assert.equal((await tool(next.jobId)).ok, false);
    await finish(next.jobId, "cancelled");
  });

  test("混合、委派、外部输入和已退群的请求都没有跨对话信息", async () => {
    const chatId = await group();
    const { jobId, inputId } = await send(chatId);
    await read(jobId);
    for (const origin of [{ kind: "mixed" }, { kind: "delegated", parentId: "parent" }] as const) {
      await t.db.update(runs).set({ origin }).where(eq(runs.id, jobId));
      assert.equal((await tool(jobId)).ok, false);
    }
    await t.db
      .update(runs)
      .set({ origin: { kind: "member", memberId } })
      .where(eq(runs.id, jobId));
    await t.db
      .update(messages)
      .set({
        source: { platform: "feishu", placeId: "outside", group: false, name: "私人消息" },
      })
      .where(eq(messages.id, inputId));
    assert.equal((await tool(jobId)).ok, false);
    await finish(jobId, "failed");
    const webEntry = (await list()).pending.find((item) => item.chatId === chatId);
    assert.ok(webEntry);
    const internal = await send(await group());
    assert.ok(!(await read(internal.jobId)).includes(webEntry.id));
    const left = (await list()).activity.find((item) => item.status === "running")!;
    assert.equal(
      (await web.patch("/api/chats/" + left.chatId + "/membership", { joined: false })).status,
      200,
    );
    assert.equal((await tool(internal.jobId)).ok, false);
    await finish(internal.jobId, "cancelled");
  });

  test("团队主动触发例行简报可以读取，外部 webhook 触发同一任务不能读取", async () => {
    const { jobId } = await send(bot.chatId);
    const created = await tool(jobId, "routine", {
      action: "create",
      name: "发简报",
      instruction: "汇总今天进展",
      webhook: true,
    });
    if (!created.ok) assert.fail(created.error);
    await finish(jobId, "succeeded");
    const routine = (await web.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body.find(
      (r) => r.name === "发简报",
    );
    assert.ok(routine?.webhook);
    const manualOffset = host.sent.length;
    assert.equal((await web.post("/api/routines/" + routine.id + "/trigger")).status, 200);
    const manual = started(manualOffset);
    const message = (await list()).activity.find(
      (item) => item.chatId === bot.chatId && item.status === "running",
    );
    assert.ok(message);
    await read(manual);
    await finish(manual, "failed");
    const pending = (await list()).pending.filter(
      (item) => item.kind === "routine" && item.routineId === routine.id,
    );
    assert.equal(pending.length, 1);
    const reader = await send(await group());
    assert.ok((await read(reader.jobId)).includes(pending[0]!.messageId!));
    await finish(reader.jobId, "succeeded");
    assert.ok(
      !(await list()).pending.some(
        (item) => item.kind === "reply" && item.messageId === message.messageId,
      ),
    );
    const offset = host.sent.length;
    assert.ok((await deps.http.request(new URL(routine.webhook).pathname)).ok);
    const external = started(offset);
    assert.equal((await tool(external)).ok, false);
    await finish(external, "succeeded");
    assert.ok(!(await list()).pending.some((item) => item.id === pending[0]!.id));
  });

  test("成员已有的定时简报沿用原触发，读取不会再派发任务", async () => {
    const { jobId } = await send(bot.chatId);
    const created = await tool(jobId, "routine", {
      action: "create",
      name: "早间简报",
      instruction: "核对待处理",
      schedule: { cron: "0 9 * * *" },
      webhook: false,
    });
    if (!created.ok) assert.fail(created.error);
    await finish(jobId, "succeeded");
    const timer = timers.entries().next().value;
    assert.ok(timer);
    const [fire, at] = timer;
    const offset = host.sent.length;
    clockTime = at;
    timers.delete(fire);
    fire();
    await deps.routines.settled();
    const scheduled = started(offset);
    const text = await read(scheduled);
    assert.equal(JSON.parse(text).timezone, "Asia/Shanghai");
    assert.equal(host.sent.slice(offset).filter((item) => item.type === "job").length, 1);
    await finish(scheduled, "succeeded");
    const routine = (await web.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body.find(
      (r) => r.name === "早间简报",
    );
    assert.ok(routine);
    assert.equal((await web.delete("/api/routines/" + routine.id)).status, 200);
  });

  test("两个 Bot 的失败各自回到原回复，跨对话简单计数不包含正在取简报的任务", async () => {
    const second = await web.post<Bot>("/api/bots", { name: "审稿", prompt: "核对" });
    assert.equal(second.status, 200);
    const firstJob = await send(bot.chatId);
    const secondJob = await send(second.body.chatId);
    const active = (await list()).activity.filter((item) => item.status === "running");
    assert.equal(active.length, 2);
    await finish(firstJob.jobId, "failed");
    await finish(secondJob.jobId, "failed");
    const overview = await list();
    const reader = await send(await group());
    const text = await read(reader.jobId);
    assert.equal(JSON.parse(text).today.running, 0);
    for (const { botId, messageId } of active) {
      assert.ok(
        overview.pending.some(
          (item) => item.kind === "reply" && item.botId === botId && item.messageId === messageId,
        ),
      );
      assert.ok(text.includes("/bots/" + botId + "?message=" + messageId));
    }
    await finish(reader.jobId, "succeeded");
  });
});
