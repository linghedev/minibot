import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Routine, ServerEvent, TriggerResult } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import type { Clock } from "./scheduler.service.ts";
import { routines } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };
// 上海时间 2026-12-15（周二）09:30，定时器不会到点。
const NOW = Date.parse("2026-12-15T01:30:00Z");
const clock: Clock = { now: () => NOW, setTimer: () => () => {} };

// 这一组测试按顺序进行，共用一套依赖。例行任务直接写进库里：建和改只能由 Bot 经 routine 工具做，见 routines.test.ts。
describe("例行任务的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let bot: Bot;
  let cronId: string;
  let hookId: string;
  const events: ServerEvent[] = [];

  test("没登录都是 401", async () => {
    deps = await testDeps(t.db, { clock, serverUrl: "https://bot.example.com" });
    const browser = new FakeSocket();
    deps.events.attach(browser.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    browser.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/bots/b/routines"),
      await web.patch("/api/routines/r", { enabled: false }),
      await web.delete("/api/routines/r"),
      await web.post("/api/routines/r/trigger"),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m", timezone: "Asia/Shanghai" });
    [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    // 分两次插入：同一条语句插入的几行创建时间相同，列表就按 id 排了。
    const insert = async (values: typeof routines.$inferInsert) =>
      (await t.db.insert(routines).values(values).returning())[0]!;
    const a = await insert({
      botId: bot.id,
      name: "每日巡检",
      instruction: "查磁盘",
      cron: "0 9 * * 1-5",
      cronText: "工作日 09:00",
      channelId: bot.chatId,
    });
    const b = await insert({
      botId: bot.id,
      name: "告警",
      instruction: "排查",
      webhookToken: "tok",
      timezone: "UTC",
      onceAt: new Date("2027-01-01T00:00:00Z"),
      channelId: bot.chatId,
    });
    [cronId, hookId] = [a.id, b.id];
    await deps.routines.start();
  });

  test("按 Bot 列出：时区总有值，webhook 是完整链接；没有这个 Bot 时 404", async () => {
    const res = await web.get<Routine[]>(`/api/bots/${bot.id}/routines`);
    assert.equal(res.status, 200);
    assert.deepEqual(res.body, [
      {
        id: cronId,
        revision: 1,
        botId: bot.id,
        name: "每日巡检",
        instruction: "查磁盘",
        schedule: {
          kind: "cron",
          cron: "0 9 * * 1-5",
          text: "工作日 09:00",
          timezone: "Asia/Shanghai",
        },
        chatId: bot.chatId,
        enabled: true,
        nextAt: Date.parse("2026-12-16T01:00:00Z"),
        count: 0,
      },
      {
        id: hookId,
        revision: 1,
        botId: bot.id,
        name: "告警",
        instruction: "排查",
        schedule: { kind: "once", at: Date.parse("2027-01-01T00:00:00Z"), timezone: "UTC" },
        webhook: "https://bot.example.com/hook/tok",
        chatId: bot.chatId,
        enabled: true,
        nextAt: Date.parse("2027-01-01T00:00:00Z"),
        count: 0,
      },
    ]);
    const missing = await web.get("/api/bots/nope/routines");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这个 Bot" }]);
  });

  test("启用停用：发 changed；请求体不对 400，不存在 404", async () => {
    events.length = 0;
    const off = await web.patch<Routine>(`/api/routines/${cronId}`, { enabled: false });
    assert.equal(off.status, 200);
    assert.equal(off.body.enabled, false);
    assert.equal(off.body.nextAt, undefined);
    assert.deepEqual(events, [{ type: "changed", resource: "routines", botId: bot.id }]);
    const on = await web.patch<Routine>(`/api/routines/${cronId}`, { enabled: true });
    assert.equal(on.body.nextAt, Date.parse("2026-12-16T01:00:00Z"));
    const bad = await web.patch(`/api/routines/${cronId}`, { enabled: "no" });
    assert.deepEqual([bad.status, bad.body], [400, { error: "enabled 要是 true 或 false" }]);
    const missing = await web.patch("/api/routines/nope", { enabled: true });
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这条例行任务" }]);
  });

  test("立即触发：返回触发标记，对话里那条指令的 via 是 manual，发 changed；不存在 404", async () => {
    events.length = 0;
    const res = await web.post<TriggerResult>(`/api/routines/${cronId}/trigger`);
    assert.equal(res.status, 200);
    const message = events.find((e) => e.type === "message");
    assert.ok(message?.type === "message");
    assert.equal(message.message.fireId, res.body.fireId);
    assert.deepEqual(message.message.author, {
      kind: "routine",
      id: cronId,
      botId: bot.id,
      name: "每日巡检",
      via: "manual",
    });
    assert.ok(events.some((e) => e.type === "changed" && e.resource === "routines"));
    const [row] = await t.db.select().from(routines).where(eq(routines.id, cronId));
    assert.deepEqual(
      [row!.count, row!.lastStatus, row!.lastFireId],
      [1, "running", res.body.fireId],
    );
    const listed = (await web.get<Routine[]>(`/api/bots/${bot.id}/routines`)).body[0]!;
    assert.deepEqual([listed.lastAt, listed.lastStatus, listed.count], [NOW, "running", 1]);
    const missing = await web.post("/api/routines/nope/trigger");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这条例行任务" }]);
  });

  test("开通链接保留原定时和对话，重复开通不会更换链接", async () => {
    const config = { routineId: cronId, filter: { field: "action", value: "opened" } };
    const before = deps.routines.scheduled().get(cronId);
    const { body } = await web.post<Routine>("/api/triggers", config);
    assert.equal(body.chatId, bot.chatId);
    assert.equal(body.schedule?.kind, "cron");
    assert.equal(deps.routines.scheduled().get(cronId), before);
    const url = new URL(body.webhook!);
    assert.equal(url.origin, "https://bot.example.com");
    assert.equal((await web.post("/api/triggers", config)).status, 409);
    const listed = (await web.get<Routine[]>("/api/triggers")).body.find((r) => r.id === cronId);
    assert.equal(listed?.webhook, body.webhook);
    assert.deepEqual(listed?.filter, config.filter);
    assert.deepEqual((await web.get(url.pathname + "?action=closed")).body, { filtered: true });
    const path = "/api/triggers/" + cronId;
    assert.equal((await web.patch(path, { filter: { field: "a..b", value: "x" } })).status, 400);
    assert.equal((await web.patch<Routine>(path, { filter: null })).body.filter, undefined);
  });

  test("删除：发 changed，再删 404", async () => {
    events.length = 0;
    const res = await web.delete(`/api/routines/${hookId}`);
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.deepEqual(events, [{ type: "changed", resource: "routines", botId: bot.id }]);
    assert.equal(deps.routines.scheduled().has(hookId), false);
    const again = await web.delete(`/api/routines/${hookId}`);
    assert.deepEqual([again.status, again.body], [404, { error: "没有这条例行任务" }]);
    deps.routines.stop();
  });
});
