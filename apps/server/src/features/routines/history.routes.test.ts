import assert from "node:assert/strict";
import { after, before, describe, test } from "node:test";
import type {
  ApiError,
  Bot,
  MessagePage,
  Routine,
  RoutineHistoryPage,
  TriggerResult,
} from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { routineOccurrences, routines, runs } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner, type FakeSocket } from "#testing/runner.ts";
import type { Clock } from "./scheduler.service.ts";

const NOW = Date.parse("2027-03-14T07:00:00Z");
const MINUTE = 60_000;
const boss = { name: "老板", email: "owner@example.com", password: "correct horse" };

describe("Bot 的例行任务执行记录接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let second: ReturnType<typeof testClient>;
  let bot: Bot;
  let other: Bot;
  let runner: FakeSocket;
  let now = NOW;
  let cronId: string;
  let onceId: string;
  let webhookId: string;
  const timers = new Map<() => void, number>();
  const clock: Clock = {
    now: () => now,
    setTimer(fn, ms) {
      timers.set(fn, now + ms);
      return () => timers.delete(fn);
    },
  };
  const path = () => `/api/bots/${bot.id}/routines/history`;
  const read = async (query = "") => {
    const page = await web.get<RoutineHistoryPage>(path() + query);
    assert.equal(page.status, 200);
    return page.body;
  };
  const messages = async (fireId: string) => {
    const page = await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages?limit=100`);
    return page.body.messages.filter((m) => m.fireId === fireId);
  };
  const jobs = () => runner.sent.filter((m) => m.type === "job");
  async function finish(status: "succeeded" | "failed" | "partial" | "cancelled") {
    const jobId = jobs().at(-1).jobId;
    runner.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text: "正在核对" } });
    runner.receive({
      type: "done",
      jobId,
      seq: 2,
      status,
      ...(status === "failed" && { error: "无法连接目标" }),
    });
    await deps.runs.settled();
    await deps.routines.settled();
  }

  before(async () => {
    deps = await testDeps(t.db, { clock });
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    web = testClient(deps.http);
    second = testClient(deps.http);
    await web.post("/api/setup", boss);
    await web.patch("/api/settings", { defaultModel: "faux/m", timezone: "Asia/Shanghai" });
    assert.equal((await second.post("/api/login", boss)).status, 200);
    bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    other = (
      await web.post<Bot>("/api/bots", { machineId: bot.machineId, name: "另一个", prompt: "" })
    ).body;
    assert.ok(other.id);
    const base = { botId: bot.id, channelId: bot.chatId, instruction: "核对本周报名" };
    const saved = await t.db
      .insert(routines)
      .values([
        {
          ...base,
          name: "报名统计",
          cron: "* * * * *",
          nextAt: new Date(NOW - MINUTE),
          nextRevision: 1,
          nextTimezone: "Asia/Shanghai",
        },
        { ...base, name: "截止提醒", onceAt: new Date(NOW + 10_000) },
        { ...base, name: "收到报名", webhookToken: "sign-up" },
      ])
      .returning();
    cronId = saved[0]!.id;
    onceId = saved[1]!.id;
    webhookId = saved[2]!.id;
    await deps.routines.start();
  });
  after(() => deps?.routines.stop());

  test("需要登录，拒绝无效游标与页长，不能检查非监控任务", async () => {
    const guest = testClient(deps.http);
    assert.equal((await guest.get(path())).status, 401);
    assert.equal((await guest.post("/api/routine-occurrences/r/makeup")).status, 401);
    assert.equal((await guest.post("/api/routines/r/check")).status, 401);
    assert.equal((await web.get("/api/bots/missing/routines/history")).status, 404);
    assert.equal((await web.post("/api/routine-occurrences/missing/makeup")).status, 404);
    assert.equal((await web.post(`/api/routines/${cronId}/check`)).status, 409);
    for (const query of ["?before=missing", "?before=%00", "?limit=0", "?limit=101", "?limit=1.5"])
      assert.equal((await web.get(path() + query)).status, 400, query);
  });

  test("两个登录窗口同时补跑一段漏跑，只产生一套消息，简报改为最近一次失败", async () => {
    const [missed] = (await read()).items;
    assert.ok(missed);
    assert.deepEqual(
      [missed.status, missed.scheduledAt, missed.missedThrough],
      ["missed", NOW - MINUTE, NOW],
    );
    const url = `/api/routine-occurrences/${missed.id}/makeup`;
    const results = await Promise.all([
      web.post<TriggerResult>(url),
      second.post<TriggerResult>(url),
    ]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    const { fireId } = results.find((r) => r.status === 200)!.body;
    assert.equal(jobs().length, 1);
    const group = await messages(fireId);
    assert.equal(group.length, 2);
    const [item] = (await read()).items;
    assert.ok(item);
    assert.deepEqual(
      [item.id, item.via, item.status, item.fireId, item.startedAt, item.endedAt],
      [missed.id, "makeup", "running", fireId, NOW, undefined],
    );
    assert.deepEqual(
      [item.messageId, ...item.replyIds],
      group.map((m) => m.id),
    );
    assert.equal(group[0]!.author.kind === "routine" && group[0]!.author.via, "manual");
    assert.equal(deps.routines.scheduled().get(cronId), NOW + MINUTE);
    assert.deepEqual(await deps.routines.outstanding(), []);
    await finish("failed");
    const [done] = (await read()).items;
    assert.equal(done!.reason, "无法连接目标");
    assert.deepEqual([done!.status, done!.endedAt], ["failed", NOW]);
    assert.deepEqual(await deps.routines.outstanding(), [
      {
        id: missed.id,
        routineId: cronId,
        name: "报名统计",
        botId: bot.id,
        chatId: bot.chatId,
        at: NOW,
        status: "failed",
        messageId: item.messageId,
      },
    ]);
    const again = await second.post<ApiError>(url);
    assert.equal(again.status, 409);
    assert.match(again.body.error, /已经补跑/);
    assert.equal(jobs().length, 1);
  });

  test("同一毫秒手动触发和 webhook 分页不重不漏，按简报链接取得旧记录", async () => {
    const trigger = await web.post<TriggerResult>(`/api/routines/${cronId}/trigger`);
    assert.equal(trigger.status, 200);
    await finish("partial");
    assert.equal((await deps.routines.outstanding())[0]?.status, "partial");
    const hook = await web.post<TriggerResult>("/hook/sign-up", { title: "收件人信息" });
    assert.equal(hook.status, 202);
    await finish("cancelled");
    const page = await read("?limit=2");
    assert.equal(page.hasMore, true);
    assert.deepEqual(
      page.items.map((r) => [r.via, r.status, r.fireId, r.scheduledAt]),
      [
        ["webhook", "cancelled", hook.body.fireId, undefined],
        ["manual", "partial", trigger.body.fireId, undefined],
      ],
    );
    assert.equal(page.items[0]!.instruction, "核对本周报名");
    assert.doesNotMatch(JSON.stringify(page), /收件人信息|sign-up/);
    const cursor = page.items[1]!.id;
    const rest = await read(`?limit=2&before=${cursor}`);
    assert.equal(rest.hasMore, false);
    assert.deepEqual(
      rest.items.map((r) => r.via),
      ["makeup"],
    );
    const record = rest.items[0]!;
    assert.deepEqual(await read(`?occurrence=${record.id}`), { items: [record], hasMore: false });
    assert.equal((await read(`?routineId=${cronId}`)).items.length, 2);
    assert.equal((await web.get(path() + `?routineId=${webhookId}&before=${cursor}`)).status, 400);
    const otherPath = `/api/bots/${other.id}/routines/history`;
    assert.equal((await web.get(otherPath + `?before=${cursor}`)).status, 400);
    assert.deepEqual((await web.get(otherPath + `?occurrence=${record.id}`)).body, {
      items: [],
      hasMore: false,
    });
    await web.post(`/api/routines/${cronId}/trigger`);
    await finish("succeeded");
    assert.deepEqual(await deps.routines.outstanding(), []);
  });

  test("一次性任务到点后定义自动删除，历史仍可结算、翻页、按消息回原文", async () => {
    now = NOW + 12_000;
    for (const [fn, at] of timers)
      if (at <= now) {
        timers.delete(fn);
        fn();
      }
    await deps.routines.settled();
    const list = (await web.get<Routine[]>(`/api/bots/${bot.id}/routines`)).body;
    assert.equal(
      list.some((r) => r.id === onceId),
      false,
    );
    const [active] = (await read(`?routineId=${onceId}`)).items;
    assert.ok(active?.fireId);
    assert.deepEqual(
      [active.status, active.scheduledAt, active.startedAt, active.timezone],
      ["running", NOW + 10_000, NOW + 12_000, "Asia/Shanghai"],
    );
    now += 2_000;
    await finish("succeeded");
    await deps.routines.start();
    const [ended] = (await read("?limit=1")).items;
    assert.deepEqual(ended, { ...active, status: "succeeded", endedAt: now });
    assert.deepEqual(
      [ended!.messageId, ...ended!.replyIds],
      (await messages(active.fireId)).map((m) => m.id),
    );
    assert.equal((await web.post(`/api/routine-occurrences/${active.id}/makeup`)).status, 409);
    assert.equal((await web.delete(`/api/routines/${webhookId}`)).status, 200);
    assert.equal((await read(`?routineId=${webhookId}`)).items[0]?.name, "收到报名");
  });

  test("只来得及保存 Bot 的结果时，启动按真实结果和结束时间收尾，不当成中断", async () => {
    const { fireId } = (await web.post<TriggerResult>(`/api/routines/${cronId}/trigger`)).body;
    now += 1_000;
    await finish("partial");
    const [saved] = (await read("?limit=1")).items;
    assert.ok(saved);
    assert.equal(saved.fireId, fireId);
    // 模拟回复已持久化、调度器尚未来得及处理结束事件的进程退出。对话的时钟也调到本测试的时间。
    await t.db
      .update(runs)
      .set({ endedAt: new Date(now) })
      .where(eq(runs.fireId, fireId));
    await t.db
      .update(routineOccurrences)
      .set({ status: "running", endedAt: null, reason: null })
      .where(eq(routineOccurrences.id, saved.id));
    await t.db.update(routines).set({ lastStatus: "running" }).where(eq(routines.id, cronId));
    now += 3_000;
    await deps.routines.start();
    const [restored] = (await read("?limit=1")).items;
    assert.deepEqual(restored, saved);
    const [current] = (await deps.routines.list(bot.id, "")).filter((r) => r.id === cronId);
    assert.equal(current!.lastStatus, "partial");
  });

  test("进程退出时仍在执行，先恢复对话再核对发生记录，重启不重放也不允许补跑", async () => {
    const { fireId } = (await web.post<TriggerResult>(`/api/routines/${cronId}/trigger`)).body;
    const [active] = (await read("?limit=1")).items;
    assert.ok(active);
    assert.equal(active.fireId, fireId);
    deps.routines.stop();
    now += 4_000;
    const restarted = await testDeps(t.db, { clock });
    try {
      assert.equal(await restarted.runs.recover(), 1);
      await restarted.routines.start();
      const [restored] = (await restarted.routines.history(bot.id, { occurrence: active.id }))
        .items;
      assert.ok(restored);
      assert.deepEqual(restored, {
        ...active,
        status: "interrupted",
        endedAt: now,
        reason: restored.reason,
      });
      assert.match(restored.reason!, /重启.*中断/);
      assert.equal((await restarted.routines.outstanding())[0]?.id, active.id);
      await assert.rejects(restarted.routines.makeup(active.id), /只能补跑错过/);
      assert.deepEqual(
        (await messages(fireId)).map((m) => m.id),
        [active.messageId, ...active.replyIds],
      );
      assert.equal(await restarted.runs.recover(), 0);
      await restarted.routines.start();
      assert.deepEqual((await read("?limit=1")).items, [restored]);
    } finally {
      restarted.routines.stop();
    }
  });
});
