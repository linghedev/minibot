import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, ChatImpact, Message, ServerEvent } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { channels, messages, routines, runs } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

// 例行任务用的时钟，按 `testDeps` 收的参数取类型。
type Clock = NonNullable<NonNullable<Parameters<typeof testDeps>[1]>["clock"]>;

// 定时器只记下来，不会自己到点：测试看的是删除之后它被取消了。
function recordingClock() {
  const timers: { fn: () => void; live: boolean }[] = [];
  const clock: Clock = {
    now: () => Date.parse("2026-12-15T01:30:00Z"),
    setTimer(fn) {
      const timer = { fn, live: true };
      timers.push(timer);
      return () => {
        timer.live = false;
      };
    },
  };
  return { clock, timers };
}

// 这一组测试按顺序进行，共用一套依赖：主机 m1 上是自动建的「团队助手」Bot，默认模型是 faux/m。
describe("删除群聊的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  const time = recordingClock();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let runner: FakeSocket;
  let bot: Bot;
  const events: ServerEvent[] = [];

  test("没登录 401；没有这个对话 404；Bot 自己的对话不能删（409）", async () => {
    deps = await testDeps(t.db, { clock: time.clock });
    web = testClient(deps.http);
    for (const res of [await web.get("/api/chats/x/impact"), await web.delete("/api/chats/x")])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    page.send = (text) => void events.push(JSON.parse(text));

    assert.equal((await web.get("/api/chats/nope/impact")).status, 404);
    assert.equal((await web.delete("/api/chats/nope")).status, 404);
    for (const res of [
      await web.get(`/api/chats/${bot.chatId}/impact`),
      await web.delete(`/api/chats/${bot.chatId}`),
    ])
      assert.deepEqual(
        [res.status, res.body],
        [409, { error: "Bot 自己的对话不能删除，它跟着 Bot 走。要删掉它，就删除这个 Bot" }],
      );
    assert.ok((await web.get<Chat[]>("/api/chats")).body.some((c) => c.id === bot.chatId));
  });

  test("删除：先停掉执行中的任务，例行任务和定时器一起删掉，消息全删，发 changed", async () => {
    const chat = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
    const empty = await web.get<ChatImpact>(`/api/chats/${chat.id}/impact`);
    assert.deepEqual(empty.body, { messages: 0, routines: [] });

    await web.post<Message>(`/api/chats/${chat.id}/messages`, { text: "大家好" });
    const sent = await web.post<Message>(`/api/chats/${chat.id}/messages`, {
      text: "@团队助手 查磁盘",
    });
    assert.equal(sent.status, 200);
    const job = runner.sent.find((m) => m.type === "job");
    assert.ok(job, "主机 Bot 被唤醒，任务下发了");
    // 再插一条别的群聊的例行任务，删这个群聊时它不受影响。
    const other = (await web.post<Chat>("/api/chats", { name: "别的" })).body;
    const [routine] = await t.db
      .insert(routines)
      .values({
        botId: bot.id,
        name: "每分钟",
        instruction: "看看负载",
        cron: "* * * * *",
        channelId: chat.id,
      })
      .returning();
    const [kept] = await t.db
      .insert(routines)
      .values({
        botId: bot.id,
        name: "每天",
        instruction: "看看磁盘",
        cron: "0 9 * * *",
        channelId: other.id,
      })
      .returning();
    await deps.routines.start();
    assert.ok(deps.routines.scheduled().has(routine!.id));

    const impact = await web.get<ChatImpact>(`/api/chats/${chat.id}/impact`);
    // 两条成员的消息，加上主机 Bot 正在写的那条回复。
    assert.deepEqual(impact.body, {
      messages: 3,
      routines: [{ id: routine!.id, name: "每分钟", botId: bot.id }],
    });

    events.length = 0;
    const res = await web.delete(`/api/chats/${chat.id}`);
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.deepEqual(runner.sent.at(-1), { type: "abort", jobId: job.jobId });
    assert.equal(deps.hub.job(job.jobId), undefined);
    assert.deepEqual(
      // 任务停下时还有 machines、bots 的 changed（执行中的任务数变了），这里只看删除本身发的。
      events.filter(
        (e) => e.type === "changed" && (e.resource === "routines" || e.resource === "chats"),
      ),
      [
        { type: "changed", resource: "routines", botId: bot.id },
        { type: "changed", resource: "chats" },
      ],
    );

    assert.deepEqual(await t.db.select().from(channels).where(eq(channels.id, chat.id)), []);
    assert.deepEqual(await t.db.select().from(messages).where(eq(messages.channelId, chat.id)), []);
    assert.deepEqual(await t.db.select().from(runs).where(eq(runs.channelId, chat.id)), []);
    assert.deepEqual(
      (await t.db.select().from(routines)).map((r) => r.id),
      [kept!.id],
    );
    assert.deepEqual([...deps.routines.scheduled().keys()], [kept!.id]);
    assert.ok(time.timers.filter((timer) => timer.live).length >= 1);
    const chats = (await web.get<Chat[]>("/api/chats")).body;
    assert.ok(!chats.some((c) => c.id === chat.id));
    assert.equal((await web.get(`/api/chats/${chat.id}/messages`)).status, 404);

    // 被停掉的任务之后才报上来的结束，对话已经没了，不出错。
    runner.receive({ type: "done", jobId: job.jobId, seq: 1, status: "cancelled" });
    await deps.runs.settled();
    await deps.routines.settled();
  });

  test("例行任务被级联删掉（没有经过 routines.remove）时，到点只是丢掉定时器，不出错", async () => {
    const chat = (await web.post<Chat>("/api/chats", { name: "临时" })).body;
    const [routine] = await t.db
      .insert(routines)
      .values({
        botId: bot.id,
        name: "临时巡检",
        instruction: "看看",
        cron: "* * * * *",
        channelId: chat.id,
      })
      .returning();
    await deps.routines.start();
    assert.ok(deps.routines.scheduled().has(routine!.id));
    await t.db.delete(channels).where(eq(channels.id, chat.id));
    const before = runner.sent.length;
    for (const timer of time.timers.filter((x) => x.live)) {
      timer.live = false;
      timer.fn();
    }
    await deps.routines.settled();
    assert.ok(!deps.routines.scheduled().has(routine!.id));
    assert.equal(runner.sent.filter((m, i) => i >= before && m.type === "job").length, 1);
  });
});
