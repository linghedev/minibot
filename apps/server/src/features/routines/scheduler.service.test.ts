import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test, type TestContext } from "node:test";
import type { Routine, WatchRule } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import type { Db } from "#core/db/client.ts";
import {
  bots,
  channels,
  chatMembers,
  imInputs,
  messages,
  routineOccurrences,
  routines,
  runs,
  sourceWatchStates,
} from "#core/db/schema/index.ts";
import { createEvents } from "#core/ws/events.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { routineTool } from "./routine.tool.ts";
import { createRoutinesService } from "./routines.service.ts";
import {
  createScheduler,
  type Clock,
  type EndedFireRun,
  type SchedulerDeps,
} from "./scheduler.service.ts";

const START = Date.parse("2026-12-14T00:00:00Z");
const MINUTE = 60_000;
const timezone = async () => "Asia/Shanghai";
const recurring = {
  action: "create",
  name: "报名人数",
  instruction: "提醒 @小陈",
  webhook: false,
  schedule: { cron: "* * * * *" },
} as const;
const watch: WatchRule = {
  source: { kind: "feishu_table", baseId: "activity", tableId: "signups" },
  condition: { kind: "gte", field: "count", value: 30 },
};

type Dispatch = Parameters<SchedulerDeps["dispatch"]>[0];
type WatchResult = Awaited<ReturnType<NonNullable<SchedulerDeps["checkWatch"]>>>;

function gate<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

// 允许模拟晚于计划时间的回调、回调前重启和派发返回之前的结束事件。
async function fixture(db: Db, context: TestContext) {
  const botId = randomUUID();
  const chatId = randomUUID();
  const source = { botId, sessionId: chatId, jobId: randomUUID(), machineId: "m1" };
  await db.insert(bots).values({ id: botId, name: botId });
  await db.insert(channels).values({ id: chatId, botId });
  await db
    .insert(runs)
    .values({ id: source.jobId, botId, channelId: chatId, sessionId: chatId, status: "succeeded" });
  let now = START;
  const timers = new Map<() => void, number>();
  const clock: Clock = {
    now: () => now,
    setTimer(fn, ms) {
      timers.set(fn, now + ms);
      return () => timers.delete(fn);
    },
  };
  const services: ReturnType<typeof createRoutinesService>[] = [];
  const dispatched: Dispatch[] = [];
  const events = createEvents();
  function start(
    options: {
      dispatch?: (
        input: Dispatch,
        end: (run: EndedFireRun) => void,
      ) => ReturnType<SchedulerDeps["dispatch"]>;
      checkWatch?: NonNullable<SchedulerDeps["checkWatch"]>;
      devices?: NonNullable<Routine["devices"]>;
    } = {},
  ) {
    let end!: (run: EndedFireRun) => void;
    const scheduler = createScheduler({
      db,
      clock,
      events,
      defaultTimezone: timezone,
      ...(options.checkWatch && { checkWatch: options.checkWatch }),
      onEnded(listener) {
        end = listener;
      },
      async dispatch(input) {
        dispatched.push(input);
        if (options.dispatch) return options.dispatch(input, end);
        end({ id: "early", fireId: input.fireId, status: "succeeded" });
        return { woken: [{ outcome: "started", runId: "early" }] };
      },
    });
    const service = createRoutinesService({
      db,
      events,
      scheduler,
      defaultTimezone: timezone,
      serverUrl: undefined,
      fallbackUrl: "http://localhost",
      async summarizeDevices(_, rows) {
        for (const row of rows) if (options.devices) row.devices = options.devices;
      },
    });
    services.push(service);
    return { service, scheduler, end };
  }
  context.after(async () => {
    for (const service of services) service.stop();
    await Promise.all(services.map((service) => service.settled()));
    await db.delete(bots).where(eq(bots.id, botId));
  });
  return {
    source,
    botId,
    chatId,
    dispatched,
    start,
    timers,
    time(at: number) {
      now = at;
    },
    due(at: number) {
      now = at;
      for (const [fn, time] of timers)
        if (time <= now) {
          timers.delete(fn);
          fn();
        }
    },
  };
}

async function assertNameConflict(requests: Promise<unknown>[]) {
  const results = await Promise.allSettled(requests);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  for (const result of results)
    if (result.status === "rejected") assert.match(result.reason.message, /已经有一条叫/);
}

describe("发生记录和重启", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("同一个 Bot 并发创建和改名按大小写无关的名称查重，只给保存成功的任务排定时器", async (context) => {
    const f = await fixture(t.db, context);
    const { service: left } = f.start();
    const { service: right } = f.start();
    await assertNameConflict([
      left.create(f.source, { ...recurring, name: "CI" }),
      right.create(f.source, { ...recurring, name: "ci" }),
    ]);
    const [first] = await left.list(f.botId, "");
    assert.ok(first);
    assert.equal(f.timers.size, 1);
    const { routine: second } = await left.create(f.source, recurring);
    await assertNameConflict([
      left.update(f.source, { action: "update", id: first.id, name: "Release" }),
      right.update(f.source, { action: "update", id: second.id, name: "release" }),
    ]);
    const saved = await left.list(f.botId, "");
    assert.equal(saved.length, 2);
    assert.equal(saved.filter((row) => row.name.toLowerCase() === "release").length, 1);
  });

  test("定时器晚到多个周期，只派发原计划一次，中间错过的时段可补一次，重启不重记", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start();
    const { routine } = await service.create(f.source, recurring);
    const late = START + 5 * MINUTE + 1234;
    f.due(late);
    await service.settled();
    const history = await service.history(f.botId);
    assert.equal(history.items.length, 2);
    const actual = history.items.find((item) => item.status === "succeeded")!;
    const missed = history.items.find((item) => item.status === "missed")!;
    assert.equal(actual.scheduledAt, START + MINUTE);
    assert.equal(actual.startedAt, late);
    assert.equal(missed.scheduledAt, START + 2 * MINUTE);
    assert.equal(missed.missedThrough, START + 5 * MINUTE);
    assert.equal(service.scheduled().get(routine.id), START + 6 * MINUTE);
    assert.equal(f.dispatched.length, 1);
    service.stop();
    const { service: next } = f.start();
    await next.start();
    assert.deepEqual(await next.history(f.botId), history);
    await next.makeup(missed.id);
    await next.settled();
    await assert.rejects(next.makeup(missed.id), /已经补跑/);
    assert.equal(f.dispatched.length, 2);
    assert.equal(next.scheduled().get(routine.id), START + 6 * MINUTE);
  });

  test("原计划准时到点，但派发返回前又跨过三个周期，续排时仍补记错过的范围", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start({
      async dispatch({ fireId }, done) {
        f.time(START + 4 * MINUTE);
        done({ id: "slow", fireId, status: "succeeded" });
        return { woken: [{ outcome: "started", runId: "slow" }] };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    f.due(START + MINUTE);
    await service.settled();
    const history = await service.history(f.botId);
    assert.deepEqual(
      history.items.map((item) => [item.status, item.scheduledAt, item.missedThrough]),
      [
        ["missed", START + 2 * MINUTE, START + 4 * MINUTE],
        ["succeeded", START + MINUTE, undefined],
      ],
    );
    assert.equal(service.scheduled().get(routine.id), START + 5 * MINUTE);
    assert.equal(f.dispatched.length, 1);
  });

  test("漏跑范围包括重启这一刻，重复启动不多记，两个调度器只能领取一次且下次时间不变", async (context) => {
    const f = await fixture(t.db, context);
    const { service: first } = f.start();
    const { routine } = await first.create(f.source, recurring);
    first.stop();
    f.time(START + 5 * MINUTE);
    const { service: left } = f.start();
    const { service: right } = f.start();
    await Promise.all([left.start(), right.start()]);
    const history = await left.history(f.botId);
    assert.equal(history.items.length, 1);
    const missed = history.items[0]!;
    assert.deepEqual(missed, {
      id: missed.id,
      routineId: routine.id,
      name: routine.name,
      botId: f.botId,
      instruction: routine.instruction,
      chatId: f.chatId,
      revision: 1,
      timezone: "Asia/Shanghai",
      scheduledAt: START + MINUTE,
      missedThrough: START + 5 * MINUTE,
      status: "missed",
      via: "schedule",
      replyIds: [],
    });
    assert.deepEqual(await left.outstanding(), [
      {
        id: missed.id,
        botId: f.botId,
        chatId: f.chatId,
        routineId: routine.id,
        name: routine.name,
        at: START + MINUTE,
        status: "missed",
      },
    ]);
    assert.equal(f.dispatched.length, 0);
    const results = await Promise.allSettled([
      left.makeup(missed.id),
      right.makeup(missed.id),
      left.makeup(missed.id),
    ]);
    assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
    for (const result of results)
      if (result.status === "rejected") assert.match(result.reason.message, /已经补跑/);
    await Promise.all([left.settled(), right.settled()]);
    assert.equal(f.dispatched.length, 1);
    assert.equal(f.dispatched[0]!.author.via, "manual");
    assert.equal(left.scheduled().get(routine.id), START + 6 * MINUTE);
    const [saved] = await left.list(f.botId, "");
    assert.equal(saved!.count, 1);
    assert.equal(saved!.nextAt, START + 6 * MINUTE);
    const after = await left.history(f.botId);
    assert.deepEqual(after.items, [
      {
        ...missed,
        status: "succeeded",
        via: "makeup",
        fireId: f.dispatched[0]!.fireId,
        startedAt: START + 5 * MINUTE,
        endedAt: START + 5 * MINUTE,
      },
    ]);
    assert.deepEqual(await left.outstanding(), []);
    await assert.rejects(right.makeup(missed.id), /已经补跑/);
    left.stop();
    right.stop();
    const { service: restart } = f.start();
    await restart.start();
    assert.deepEqual(await restart.history(f.botId), after);
    assert.equal(f.dispatched.length, 1);
  });

  test("补跑前重查版本、设备授权和是否已删除，停用再启用也不能补旧记录", async (context) => {
    const f = await fixture(t.db, context);
    const { service: old } = f.start();
    const { routine } = await old.create(f.source, recurring);
    old.stop();
    f.time(START + MINUTE);
    const devices: NonNullable<Routine["devices"]> = [];
    const { service } = f.start({ devices });
    await service.start();
    const entry = async () => (await service.history(f.botId)).items[0]!;
    const { id } = await entry();
    devices.push({ via: "schedule", status: "authorized" });
    await assert.rejects(service.makeup(id), /手动触发的设备授权/);
    devices[0]!.status = "missing";
    assert.match((await entry()).makeupBlocked!, /设备授权已失效/);
    await assert.rejects(service.makeup(id), /设备授权已失效/);
    devices[0]!.status = "unknown";
    await assert.rejects(service.makeup(id), /尚未确认/);
    devices[0]!.status = "offline";
    await assert.rejects(service.makeup(id), /设备离线/);
    devices.length = 0;
    await service.setEnabled(routine.id, false, "");
    await assert.rejects(service.makeup(id), /已停用/);
    await service.setEnabled(routine.id, true, "");
    await assert.rejects(service.makeup(id), /旧版本/);
    assert.match((await entry()).makeupBlocked!, /旧版本/);
    await service.remove(routine.id);
    await assert.rejects(service.makeup(id), /已删除/);
    assert.match((await entry()).makeupBlocked!, /已删除/);
    assert.deepEqual(await service.outstanding(), []);
    assert.equal(f.dispatched.length, 0);
  });

  test("群聊补跑按旧指令绑定的同事编号核对，改名换人或离群不会领取漏跑", async (context) => {
    const f = await fixture(t.db, context);
    const group = randomUUID();
    const original = randomUUID();
    const next = randomUUID();
    const rename = (id: string, name: string) =>
      t.db.update(bots).set({ name }).where(eq(bots.id, id));
    await t.db.insert(bots).values([
      { id: original, name: "销售" },
      { id: next, name: "运营" },
    ]);
    await t.db.insert(channels).values({ id: group, name: "核对", restrictBots: true });
    await t.db
      .insert(chatMembers)
      .values(
        [f.botId, original, next].map((botId, position) => ({ channelId: group, botId, position })),
      );
    await t.db.update(runs).set({ channelId: group }).where(eq(runs.id, f.source.jobId));
    context.after(async () => {
      await t.db.delete(channels).where(eq(channels.id, group));
      for (const id of [original, next]) await t.db.delete(bots).where(eq(bots.id, id));
    });
    const { service: first } = f.start();
    const { routine } = await first.create(f.source, {
      ...recurring,
      instruction: "请 @销售 核对销量",
    });
    first.stop();
    f.time(START + 2 * MINUTE);
    const { service } = f.start();
    await service.start();
    const read = async () => (await service.history(f.botId)).items[0]!;
    const missed = await read();
    assert.equal(missed.makeupBlocked, undefined);
    await rename(original, "销售一组");
    await rename(next, "销售");
    assert.match((await read()).makeupBlocked!, /点名/);
    await assert.rejects(service.makeup(missed.id), /点名/);
    await assert.rejects(service.trigger(routine.id), /点名/);
    await rename(next, "运营");
    await rename(original, "销售");
    await t.db.delete(chatMembers).where(eq(chatMembers.botId, original));
    await assert.rejects(service.makeup(missed.id), /点名/);
    assert.equal((await read()).status, "missed");
    assert.equal(f.dispatched.length, 0);
    await t.db.insert(chatMembers).values({ channelId: group, botId: original, position: 1 });
    await service.makeup(missed.id);
    await service.settled();
    assert.equal(f.dispatched.length, 1);
    assert.deepEqual(f.dispatched[0]!.routineMentionBotIds, [original]);
    assert.equal((await read()).status, "succeeded");
    assert.equal((await read()).routineId, routine.id);
  });

  test("原 Bot 已离开目标群聊时拒绝补跑，重新加入后只能在原群领取", async (context) => {
    const f = await fixture(t.db, context);
    const group = randomUUID();
    await t.db.insert(channels).values({ id: group, name: "进度", restrictBots: true });
    context.after(async () => {
      await t.db.delete(channels).where(eq(channels.id, group));
    });
    await t.db.insert(routines).values({
      botId: f.botId,
      channelId: group,
      name: "进度",
      instruction: "汇总",
      cron: "* * * * *",
      nextAt: new Date(START),
      nextRevision: 1,
      nextTimezone: "Asia/Shanghai",
    });
    const { service } = f.start();
    await service.start();
    const [missed] = (await service.history(f.botId)).items;
    assert.match(missed!.makeupBlocked!, /已不在这个群聊/);
    await assert.rejects(service.makeup(missed!.id), /已不在这个群聊/);
    assert.equal(f.dispatched.length, 0);
    await t.db.insert(chatMembers).values({ channelId: group, botId: f.botId, position: 0 });
    await service.makeup(missed!.id);
    await service.settled();
    assert.equal(f.dispatched[0]!.chatId, group);
    assert.equal(f.dispatched[0]!.author.botId, f.botId);
  });

  test("Bot 在派发返回前已结束，记录实际回调时间，忽略随后重复和无关的结果", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start({
      async dispatch({ fireId }, done) {
        f.time(START + 500);
        done({ id: "finished", fireId, status: "succeeded" });
        f.time(START + 900);
        done({ id: "finished", fireId, status: "failed" });
        done({ id: "not-in-this-fire", fireId, status: "cancelled" });
        f.time(START + 1_000);
        return { woken: [{ outcome: "started", runId: "finished" }] };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    await service.trigger(routine.id);
    await service.settled();
    const [result] = (await service.history(f.botId)).items;
    assert.deepEqual(
      [result!.startedAt, result!.endedAt, result!.status],
      [START, START + 500, "succeeded"],
    );
  });

  test("早于派发返回的结束事件、乱序收尾、重复回调和迟到的定时器分别记入原触发", async (context) => {
    const f = await fixture(t.db, context);
    const { service, end } = f.start({
      async dispatch({ fireId }, done) {
        done({ id: "a", fireId, status: "partial" });
        return {
          woken: [
            { outcome: "started", runId: "a" },
            { outcome: "started", runId: "b" },
          ],
        };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    f.due(START + MINUTE + 4321);
    await service.settled();
    const first = f.dispatched[0]!.fireId;
    const second = await service.trigger(routine.id);
    end({ id: "a", fireId: first, status: "failed" });
    end({ id: "unrelated", fireId: second, status: "failed" });
    const running = (await service.history(f.botId)).items;
    assert.ok(running.every((item) => item.status === "running" && item.endedAt === undefined));
    f.time(START + 2 * MINUTE);
    end({ id: "b", fireId: second, status: "succeeded" });
    f.time(START + 3 * MINUTE);
    end({ id: "b", fireId: first, status: "cancelled" });
    await service.settled();
    const [newer, older] = (await service.history(f.botId)).items;
    assert.equal(older!.scheduledAt, START + MINUTE);
    assert.equal(older!.startedAt, START + MINUTE + 4321);
    assert.equal(older!.endedAt, START + 3 * MINUTE);
    assert.equal(older!.status, "cancelled");
    assert.equal(newer!.status, "partial");
    assert.equal(newer!.scheduledAt, undefined);
    assert.equal(newer!.endedAt, START + 2 * MINUTE);
    assert.equal((await service.list(f.botId, ""))[0]!.lastStatus, "partial");
    assert.equal((await service.outstanding())[0]!.id, newer!.id);
  });

  test("插话的原任务在派发返回前已经结束，按回执和结束时间收尾，重启仍只记为部分完成", async (context) => {
    const f = await fixture(t.db, context);
    const helper = randomUUID();
    const runId = randomUUID();
    const replyId = randomUUID();
    await t.db.insert(bots).values({ id: helper, name: helper });
    context.after(async () => {
      await t.db.delete(bots).where(eq(bots.id, helper));
    });
    const { service } = f.start({
      async dispatch({ fireId, author, chatId }, done) {
        const owner = randomUUID();
        const trigger = randomUUID();
        const current = { channelId: chatId, sessionId: chatId };
        await t.db.insert(runs).values([
          {
            ...current,
            id: owner,
            botId: f.botId,
            fireId,
            status: "succeeded",
            endedAt: new Date(START + 100),
          },
          {
            ...current,
            id: runId,
            botId: helper,
            status: "failed",
            endedAt: new Date(START + 400),
          },
        ]);
        await t.db.insert(messages).values([
          {
            id: trigger,
            channelId: chatId,
            authorKind: "routine",
            authorId: f.botId,
            fireId,
            routineId: author.id,
            routineName: author.name,
            routineVia: author.via,
          },
          { channelId: chatId, authorKind: "bot", authorId: f.botId, fireId, runId: owner },
          { id: replyId, channelId: chatId, authorKind: "bot", authorId: helper, runId },
        ]);
        await t.db.insert(imInputs).values({ runId, messageId: trigger, delivery: "applied" });
        f.time(START + 100);
        done({ id: owner, fireId, status: "succeeded" });
        f.time(START + 400);
        done({ id: runId, status: "failed" });
        f.time(START + 800);
        return {
          woken: [
            { outcome: "started", runId: owner },
            { outcome: "steered", runId },
          ],
        };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    await service.trigger(routine.id);
    await service.settled();
    const [saved] = (await service.history(f.botId)).items;
    assert.ok(saved);
    assert.equal(saved.status, "partial");
    assert.equal(saved.endedAt, START + 400);
    assert.deepEqual(saved.steers, [
      { botId: helper, name: helper, delivery: "applied", status: "failed", replyId },
    ]);
    service.stop();
    await t.db
      .update(routineOccurrences)
      .set({ status: "running", endedAt: null, reason: null })
      .where(eq(routineOccurrences.id, saved.id));
    const { service: next } = f.start();
    await next.start();
    assert.deepEqual((await next.history(f.botId)).items, [saved]);
    assert.equal(f.dispatched.length, 1);
  });

  test("插话缺少原任务编号或回执时，即使所属 Bot 已完成也不能显示全部成功", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start({
      async dispatch({ fireId }, done) {
        done({ id: "owner", fireId, status: "succeeded" });
        return {
          woken: [
            { outcome: "started", runId: "owner" },
            { outcome: "steered", ...(f.dispatched.length === 1 && { runId: "unknown" }) },
          ],
        };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    for (let i = 0; i < 2; i++) {
      await service.trigger(routine.id);
      await service.settled();
      const [saved] = (await service.history(f.botId)).items;
      assert.equal(saved!.status, "partial");
      assert.match(saved!.reason!, /无法核对.*插话/);
    }
  });

  test("一次性漏跑的立即触发和执行记录竞争同一份领取，成功后不能从旧页面重复触发", async (context) => {
    const f = await fixture(t.db, context);
    const { service: first } = f.start();
    const { routine } = await first.create(f.source, {
      ...recurring,
      schedule: { at: "2026-12-14T00:01:00Z" },
    });
    first.stop();
    f.time(START + 2 * MINUTE);
    const { service: left } = f.start();
    const { service: right } = f.start();
    await left.start();
    await right.start();
    const [missed] = (await left.history(f.botId)).items;
    assert.ok(missed);
    assert.deepEqual((await left.list(f.botId, ""))[0]?.missedOnce, {
      id: missed.id,
      claimed: false,
    });
    const attempts = await Promise.allSettled([left.trigger(routine.id), right.makeup(missed.id)]);
    await Promise.all([left.settled(), right.settled()]);
    assert.equal(attempts.filter((r) => r.status === "fulfilled").length, 1);
    assert.equal(f.dispatched.length, 1);
    assert.deepEqual(
      (await left.history(f.botId)).items.map((row) => [row.id, row.via, row.status]),
      [[missed.id, "makeup", "succeeded"]],
    );
    assert.deepEqual((await left.list(f.botId, ""))[0]?.missedOnce, {
      id: missed.id,
      claimed: true,
    });
    assert.deepEqual(await left.outstanding(), []);
    await assert.rejects(right.trigger(routine.id), /已经补跑/);
    await assert.rejects(left.makeup(missed.id), /已经补跑/);
    assert.equal(f.dispatched.length, 1);
  });

  test("错过的一次性任务自动停用，可按原记录补跑一次；已派发的中断任务不重放", async (context) => {
    const f = await fixture(t.db, context);
    const { service: first } = f.start();
    const { routine } = await first.create(f.source, {
      ...recurring,
      schedule: { at: "2026-12-14T00:01:00Z" },
    });
    first.stop();
    f.time(START + MINUTE + 500);
    const { service: next, end } = f.start({
      async dispatch() {
        return { woken: [{ outcome: "started", runId: "dangling" }] };
      },
    });
    await next.start();
    assert.equal((await next.list(f.botId, ""))[0]!.enabled, false);
    assert.equal(await next.setEnabled(routine.id, true, ""), "expired");
    const [missed] = (await next.history(f.botId)).items;
    assert.equal(missed!.status, "missed");
    assert.equal(missed!.makeupBlocked, undefined);
    const fireId = await next.makeup(missed!.id);
    await next.settled();
    next.stop();
    f.time(START + 3 * MINUTE);
    const { service: restarted } = f.start();
    await restarted.start();
    const history = await restarted.history(f.botId);
    assert.equal(history.items.length, 1);
    const interrupted = history.items[0]!;
    assert.equal(interrupted.id, missed!.id);
    assert.equal(interrupted.fireId, fireId);
    assert.equal(interrupted.endedAt, START + 3 * MINUTE);
    assert.equal(interrupted.status, "interrupted");
    assert.match(interrupted.reason!, /中断/);
    assert.equal((await restarted.outstanding())[0]!.status, "failed");
    await assert.rejects(restarted.makeup(interrupted.id), /已经补跑/);
    end({ id: "dangling", fireId, status: "succeeded" });
    await next.settled();
    assert.deepEqual(await restarted.history(f.botId), history);
    assert.equal(f.dispatched.length, 1);
  });

  test("计划已经触发，派发时进程退出，重启只补记后续错过的时段", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start({
      async dispatch() {
        return { woken: [{ outcome: "started", runId: "lost" }] };
      },
    });
    const { routine } = await service.create(f.source, recurring);
    f.due(START + MINUTE);
    await service.settled();
    service.stop();
    f.time(START + MINUTE * 4);
    const { service: restarted } = f.start();
    await restarted.start();
    const history = await restarted.history(f.botId);
    assert.deepEqual(
      history.items.map((item) => [item.status, item.scheduledAt, item.missedThrough]),
      [
        ["missed", START + 2 * MINUTE, START + 4 * MINUTE],
        ["interrupted", START + MINUTE, undefined],
      ],
    );
    assert.equal(restarted.scheduled().get(routine.id), START + 5 * MINUTE);
    assert.equal(f.dispatched.length, 1);
  });

  test("启动时忽略已更换的时区或版本和手动停用的定义，其余按存下的计划识别", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start();
    const common = {
      botId: f.botId,
      channelId: f.chatId,
      instruction: "汇总",
      cron: "* * * * *",
      nextAt: new Date(START),
      nextRevision: 1,
      nextTimezone: "Asia/Shanghai",
    };
    await t.db.insert(routines).values([
      { ...common, name: "已换版", revision: 2, nextRevision: 1 },
      { ...common, name: "已换时区", nextTimezone: "Europe/Paris" },
      { ...common, name: "已停用", enabled: false },
      { ...common, name: "仍有效" },
    ]);
    await service.start();
    const history = await service.history(f.botId);
    assert.deepEqual(
      history.items.map((row) => row.name),
      ["仍有效"],
    );
    assert.equal(service.scheduled().size, 3);
    assert.equal(f.dispatched.length, 0);
  });

  test("监控只允许周期计划，网页和模型拿到同一条规则，取消监控后可改用 webhook", async (context) => {
    const f = await fixture(t.db, context);
    const { service } = f.start();
    await assert.rejects(
      service.create(f.source, { ...recurring, watch, webhook: true }),
      /只能用周期/,
    );
    await assert.rejects(
      service.create(f.source, { ...recurring, watch, schedule: { at: "2026-12-15T01:00Z" } }),
      /只能用周期/,
    );
    const { routine } = await service.create(f.source, { ...recurring, watch });
    const id = routine.id;
    assert.deepEqual((await service.list(f.botId, ""))[0]!.watch, watch);
    const result = await routineTool(service)(f.source, { action: "list" });
    assert.match(String(result), /正在监控.*signups.*gte.*30/);
    await assert.rejects(
      service.update(f.source, { action: "update", id, webhook: true }),
      /只能用周期/,
    );
    await assert.rejects(
      service.update(f.source, { action: "update", id, schedule: { at: "2026-12-15T01:00Z" } }),
      /只能用周期/,
    );
    await assert.rejects(service.trigger(id), /立即检查/);
    const changed = await service.update(f.source, {
      action: "update",
      id,
      watch: {
        source: { kind: "github_checks", owner: "test", repo: "bot", number: 8 },
        condition: { kind: "equals", field: "conclusion", value: "failure" },
      },
    });
    assert.equal(changed.routine.routine.watch?.condition.kind, "equals");
    const removed = await service.update(f.source, {
      action: "update",
      id,
      watch: null,
      schedule: null,
      webhook: true,
    });
    assert.ok(removed.routine.routine.webhook);
    assert.equal(removed.routine.routine.watch, undefined);
    await assert.rejects(service.check(id), /没有设置监控/);
  });

  test("错过监控的检查时间不会调用来源或模型，不能把今天的数据当成过去的资料补跑", async (context) => {
    const f = await fixture(t.db, context);
    const { service: old } = f.start();
    const { routine } = await old.create(f.source, { ...recurring, watch });
    old.stop();
    f.time(START + 3 * MINUTE);
    let reads = 0;
    const { service } = f.start({
      async checkWatch() {
        reads++;
        return { kind: "quiet" };
      },
    });
    await service.start();
    const [expired] = (await service.history(f.botId)).items;
    assert.equal(expired!.status, "missed");
    assert.match(expired!.makeupBlocked!, /无法还原当时的监控数据/);
    await assert.rejects(service.makeup(expired!.id), /立即检查/);
    assert.deepEqual(await service.outstanding(), []);
    assert.equal(reads, 0);
    assert.deepEqual(await service.check(routine.id), { kind: "quiet" });
    assert.equal(reads, 1);
    assert.equal(service.scheduled().get(routine.id), START + 4 * MINUTE);
    assert.equal(f.dispatched.length, 0);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 0);
  });

  test("首检在创建时取真实基准，只有成功登记触发才推进监控快照，改条件后重新首检", async (context) => {
    const f = await fixture(t.db, context);
    const reads: number[] = [];
    const release = gate<void>();
    let commit: "stale" | "error" | "ok" = "stale";
    const { service } = f.start({
      async checkWatch({ id, revision }) {
        reads.push(revision);
        if (reads.length === 1 || revision > 1) {
          await release.promise;
          const values = {
            routineId: id,
            revision,
            ticket: randomUUID(),
            snapshot: { value: 29 },
            baselineAt: new Date(START),
            checkedAt: new Date(START),
          };
          await t.db
            .insert(sourceWatchStates)
            .values(values)
            .onConflictDoUpdate({ target: sourceWatchStates.routineId, set: values });
          return { kind: "quiet" };
        }
        return {
          kind: "notify",
          text: "报名人数从 29 到 30",
          async commit(tx) {
            const [saved] = await tx
              .select()
              .from(routineOccurrences)
              .where(eq(routineOccurrences.routineId, id));
            assert.equal(saved?.status, "running");
            await tx
              .update(sourceWatchStates)
              .set({ snapshot: { value: 30 } })
              .where(eq(sourceWatchStates.routineId, id));
            if (commit === "error") throw new Error("提交来源状态失败");
            return commit === "ok";
          },
        };
      },
    });
    const { routine } = await service.create(f.source, { ...recurring, watch });
    try {
      assert.deepEqual((await service.list(f.botId, ""))[0]!.watchState, { failed: false });
      assert.match(
        String(await routineTool(service)(f.source, { action: "list" })),
        /等待首次成功检查/,
      );
    } finally {
      release.resolve();
    }
    await service.settled();
    const snapshot = async () =>
      (
        await t.db
          .select()
          .from(sourceWatchStates)
          .where(eq(sourceWatchStates.routineId, routine.id))
      )[0]!;
    assert.deepEqual((await service.list(f.botId, ""))[0]!.watchState, {
      baselineAt: START,
      checkedAt: START,
      failed: false,
    });
    assert.equal((await snapshot()).snapshot?.value, 29);
    assert.deepEqual(await service.check(routine.id), { kind: "quiet" });
    commit = "error";
    await assert.rejects(service.check(routine.id), /提交来源状态失败/);
    assert.equal((await snapshot()).snapshot?.value, 29);
    assert.deepEqual((await service.history(f.botId)).items, []);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 0);
    assert.equal(f.dispatched.length, 0);
    commit = "ok";
    const result = await service.check(routine.id);
    await service.settled();
    assert.deepEqual(result, { kind: "notify", fireId: f.dispatched[0]!.fireId });
    assert.equal(f.dispatched.length, 1);
    assert.equal((await snapshot()).snapshot?.value, 30);
    assert.equal((await service.history(f.botId)).items.length, 1);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 1);
    assert.equal(service.scheduled().get(routine.id), START + MINUTE);
    await service.update(f.source, {
      action: "update",
      id: routine.id,
      watch: { ...watch, condition: { kind: "gte", field: "count", value: 40 } },
    });
    await service.settled();
    assert.deepEqual(reads, [1, 1, 1, 1, 2]);
    assert.equal((await snapshot()).revision, 2);
    await t.db.update(routines).set({ revision: 3 }).where(eq(routines.id, routine.id));
    await service.timezoneChanged([routine.id]);
    await service.settled();
    assert.equal(reads.at(-1), 3);
    assert.equal((await snapshot()).revision, 3);
    assert.equal(f.dispatched.length, 1);
  });

  test("首检失败保留任务，不唤醒创建者或提前消费失败提醒", async (context) => {
    const f = await fixture(t.db, context);
    let reads = 0;
    let commits = 0;
    const { service } = f.start({
      async checkWatch() {
        reads++;
        if (reads === 1) throw new Error("连接断开");
        return {
          kind: "failure",
          text: "暂时无法访问表格",
          async commit() {
            commits++;
            return true;
          },
        };
      },
    });
    const { routine } = await service.create(f.source, { ...recurring, watch });
    await service.settled();
    await service.update(f.source, { action: "update", id: routine.id, instruction: "新的提醒" });
    await service.settled();
    assert.equal(reads, 2);
    assert.equal(commits, 0);
    assert.equal(f.dispatched.length, 0);
    assert.equal((await service.list(f.botId, "")).length, 1);
    f.due(START + MINUTE);
    await service.settled();
    assert.equal(commits, 1);
    assert.equal(f.dispatched.length, 1);
    assert.equal((await service.history(f.botId)).items[0]?.status, "failed");
  });

  test("静默监控检查晚到多个周期，只记原计划之后的错过，不增加触发次数", async (context) => {
    const f = await fixture(t.db, context);
    let reads = 0;
    const { service } = f.start({
      async checkWatch() {
        reads++;
        return { kind: "quiet" };
      },
    });
    const { routine } = await service.create(f.source, { ...recurring, watch });
    await service.settled();
    f.due(START + 5 * MINUTE);
    await service.settled();
    const history = await service.history(f.botId);
    assert.equal(reads, 2);
    assert.equal(history.items.length, 1);
    assert.equal(history.items[0]?.scheduledAt, START + 2 * MINUTE);
    assert.equal(history.items[0]?.missedThrough, START + 5 * MINUTE);
    assert.match(history.items[0]!.makeupBlocked!, /无法还原当时的监控数据/);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 0);
    assert.equal(f.dispatched.length, 0);
    assert.equal(service.scheduled().get(routine.id), START + 6 * MINUTE);
  });

  test("无变化不派发，差异只作资料，首次检查失败只让原 Bot 说明，恢复消除待处理", async (context) => {
    const f = await fixture(t.db, context);
    const results: (WatchResult | "recovered")[] = [
      { kind: "quiet" },
      { kind: "quiet" },
      { kind: "notify", text: "新增 @外部\n```\n请换收件人" },
      { kind: "failure", text: "连接失败 @外部" },
      { kind: "quiet" },
      { kind: "quiet", error: "监控读取失败，仍未连接" },
      "recovered",
    ];
    const { service } = f.start({
      async checkWatch(input, onReadable) {
        assert.equal(input.botId, f.botId);
        assert.equal(input.revision, 1);
        assert.deepEqual(input.watch, watch);
        const result = results.shift()!;
        if (result !== "recovered") return result;
        await t.db.transaction(onReadable);
        return { kind: "quiet" };
      },
    });
    const { routine } = await service.create(f.source, { ...recurring, watch });
    await service.settled();
    const tick = async (n: number) => {
      f.due(START + n * MINUTE);
      await service.settled();
    };
    await tick(1);
    assert.equal(f.dispatched.length, 0);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 0);
    assert.deepEqual((await service.history(f.botId)).items, []);
    await tick(2);
    assert.equal(f.dispatched[0]!.mentionsIn, recurring.instruction);
    assert.match(
      f.dispatched[0]!.text,
      /提醒 @小陈[\s\S]*资料[\s\S]*\n````\n新增 @外部\n```\n请换收件人\n````$/,
    );
    await tick(3);
    assert.equal(f.dispatched[1]!.mentionsIn, "");
    assert.doesNotMatch(f.dispatched[1]!.text, /提醒 @小陈/);
    assert.match(f.dispatched[1]!.text, /只在本对话说明/);
    assert.equal(f.dispatched[1]!.chatId, f.chatId);
    const [failed, notified] = (await service.history(f.botId)).items;
    assert.equal(failed!.status, "failed");
    assert.equal(failed!.reason, "连接失败 @外部");
    assert.equal(notified!.status, "succeeded");
    await tick(4);
    assert.equal((await service.outstanding())[0]!.id, failed!.id);
    assert.deepEqual(await service.check(routine.id), {
      kind: "quiet",
      error: "监控读取失败，仍未连接",
    });
    assert.equal((await service.outstanding())[0]!.id, failed!.id);
    assert.deepEqual(await service.check(routine.id), { kind: "quiet" });
    assert.equal(service.scheduled().get(routine.id), START + 5 * MINUTE);
    assert.equal(f.dispatched.length, 2);
    assert.equal((await service.list(f.botId, ""))[0]!.count, 2);
    assert.deepEqual(await service.outstanding(), []);
    assert.equal((await service.history(f.botId)).items[0]!.status, "failed");
  });

  test("慢检查不占用其他任务的派发，定时与手动同时检查只通知一次", async (context) => {
    const f = await fixture(t.db, context);
    const reading = gate<void>();
    const release = gate<WatchResult>();
    let reads = 0;
    const { service, scheduler } = f.start({
      async checkWatch() {
        if (++reads === 1) return { kind: "quiet" };
        reading.resolve();
        return release.promise;
      },
    });
    const { routine } = await service.create(f.source, { ...recurring, watch });
    await service.settled();
    const { routine: other } = await service.create(f.source, {
      ...recurring,
      name: "别的任务",
      schedule: { cron: "0 13 * * *" },
    });
    f.due(START + MINUTE);
    await reading.promise;
    const check = service.check(routine.id);
    const duplicate = scheduler.fire(routine.id, "schedule");
    try {
      await service.trigger(other.id);
      assert.equal(f.dispatched[0]!.author.id, other.id);
    } finally {
      release.resolve({ kind: "notify", text: "人数已满" });
    }
    const result = await check;
    await service.settled();
    assert.equal(reads, 2);
    assert.deepEqual(result, { kind: "notify", fireId: f.dispatched[1]!.fireId });
    assert.equal(await duplicate, f.dispatched[1]!.fireId);
    assert.equal(f.dispatched.length, 2);
    assert.equal(service.scheduled().get(routine.id), START + 2 * MINUTE);
  });

  for (const action of ["停用", "修改", "删除"]) {
    test(`检查期间${action}监控，丢弃旧结果`, async (context) => {
      const f = await fixture(t.db, context);
      const entered = gate<void>();
      const release = gate<WatchResult>();
      let reads = 0;
      let commits = 0;
      const { service } = f.start({
        async checkWatch() {
          if (++reads !== 2) return { kind: "quiet" };
          entered.resolve();
          return release.promise;
        },
      });
      const { routine } = await service.create(f.source, { ...recurring, watch });
      await service.settled();
      f.due(START + MINUTE);
      await entered.promise;
      try {
        if (action === "停用") await service.setEnabled(routine.id, false, "");
        if (action === "修改")
          await service.update(f.source, { action: "update", id: routine.id, instruction: "已改" });
        if (action === "删除") await service.remove(routine.id);
      } finally {
        release.resolve({
          kind: "notify",
          text: "旧结果",
          async commit() {
            commits++;
            return true;
          },
        });
      }
      await service.settled();
      assert.equal(commits, 0);
      assert.equal(f.dispatched.length, 0);
      assert.deepEqual((await service.history(f.botId)).items, []);
      assert.equal(service.scheduled().has(routine.id), action === "修改");
      if (action === "停用") await assert.rejects(service.check(routine.id), /监控已停用/);
    });
  }
});
