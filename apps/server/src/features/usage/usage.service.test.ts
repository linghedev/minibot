/**
 * 用临时数据库里的原始任务、触发指令和接话判断核对汇总。每个场景独立的统计月份，模型单价来自测试目录。
 */
import assert from "node:assert/strict";
import { before, describe, test } from "node:test";
import { fauxProvider } from "@earendil-works/pi-ai";
import { bots, channels, messages, routineOccurrences, runs } from "#core/db/schema/index.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testModels } from "#testing/models.ts";
import { createUsageService } from "./usage.service.ts";

const modelRef = "usage/priced/mini";
const tokens = { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 };

describe("用量统计", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  before(async () => {
    const models = await testModels();
    const priced = fauxProvider({
      provider: "usage",
      models: [
        { id: "priced/mini", cost: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 } },
        { id: "partial", cost: { input: 1, output: 2, cacheRead: 0, cacheWrite: 0 } },
      ],
    });
    models.registerNativeProvider(priced.provider);
    await t.db.insert(bots).values([
      { id: "a", name: "小周" },
      { id: "b", name: "小林" },
    ]);
    await t.db.insert(channels).values({ id: "group", name: "运营" });
  });

  async function service(at: string, timezone = "Asia/Shanghai") {
    return createUsageService({
      db: t.db,
      models: await testModels(),
      defaultTimezone: async () => timezone,
      now: () => new Date(at),
    });
  }

  test("接话判断未选中 Bot 也入账，重复、并发和跨月重放都只记一次", async () => {
    const usage = await service("2031-01-31T15:59:59Z");
    const input = { messageId: "no-target", modelRef, ...tokens };
    await Promise.all([usage.recordSelection(input), usage.recordSelection(input)]);
    const restarted = await service("2031-01-31T16:00:00Z");
    await restarted.recordSelection({ ...input, modelRef: "unknown/new", input: 888 });
    const report = await usage.read({ period: "month" });
    assert.deepEqual(report.total, {
      runs: 0,
      selections: 1,
      ...tokens,
      estimatedUsd: 0.0003,
      uncovered: 0,
    });
    assert.deepEqual(report.selection, report.total);
    assert.deepEqual(report.models, [{ id: modelRef, name: modelRef, ...report.total }]);
    assert.deepEqual(report.bots, []);
    assert.deepEqual(report.routines, []);
    assert.equal((await restarted.read({ period: "month" })).total.selections, 0);
    assert.equal((await usage.read({ period: "month", botId: "a" })).total.selections, 0);
  });

  test("团队本地零点、周一和月初含起点，跨年和改时区后按当前设置重算", async () => {
    const times = [
      "2031-12-28T15:59:59.999Z", // 周日最后一毫秒
      "2031-12-28T16:00:00.000Z", // 周一零点
      "2031-12-31T15:59:59.999Z",
      "2031-12-31T16:00:00.000Z", // 一月一日
      "2032-01-01T15:59:59.999Z",
      "2032-01-01T16:00:00.000Z", // 一月二日
      "2032-01-01T16:00:00.001Z", // 晚于查询时间
    ];
    await t.db.insert(runs).values(
      times.map((at) => ({
        channelId: "group",
        botId: "a",
        sessionId: "group",
        modelRef,
        startedAt: new Date(at),
        status: "succeeded" as const,
        inputTokens: 1,
      })),
    );
    let zone = "Asia/Shanghai";
    const usage = createUsageService({
      db: t.db,
      models: await testModels(),
      defaultTimezone: async () => zone,
      now: () => new Date("2032-01-01T16:00:00.000Z"),
    });
    assert.equal((await usage.read({ period: "today" })).total.runs, 1);
    assert.equal((await usage.read({ period: "week" })).total.runs, 5);
    assert.equal((await usage.read({ period: "month" })).total.runs, 3);
    zone = "UTC";
    const changed = await usage.read({ period: "month" });
    assert.equal(changed.timezone, "UTC");
    assert.equal(changed.total.runs, 2);
  });

  test("夏令时结束的长日，两次相同的当地时间和零点都在今天", async () => {
    for (const at of ["03:59:59", "04:00:00", "05:30:00", "06:30:00"]) {
      const usage = await service("2030-11-03T" + at + "Z");
      await usage.recordSelection({ messageId: "dst-" + at, modelRef, ...tokens });
    }
    const usage = await service("2030-11-04T04:59:59Z", "America/New_York");
    assert.equal((await usage.read({ period: "today" })).total.selections, 3);
  });

  test("同一次触发的多个执行者、已删除的例行任务、协作、换模型重试与未记录模型", async () => {
    const usage = await service("2033-03-20T12:00:00Z");
    const base = {
      botId: "a",
      channelId: "group",
      sessionId: "group",
      modelRef,
      status: "succeeded" as const,
      startedAt: new Date("2033-03-20T01:00:00Z"),
      inputTokens: 10,
      outputTokens: 20,
      cacheReadTokens: 30,
      cacheWriteTokens: 40,
    };
    await t.db.insert(runs).values([
      { ...base, id: "owner", fireId: "fire" },
      { ...base, id: "also", fireId: "fire", botId: "b", origin: { kind: "mixed" } },
      { ...base, id: "old", status: "failed", modelRef: "faux/m" },
      { ...base, id: "retry" },
      { ...base, id: "child", botId: "b", origin: { kind: "delegated", parentId: "retry" } },
      { ...base, id: "unknown", modelRef: null },
    ]);
    await t.db.insert(routineOccurrences).values({
      botId: "a",
      channelId: "group",
      routineId: "gone",
      revision: 1,
      name: "月报",
      instruction: "汇总",
      timezone: "Asia/Shanghai",
      via: "schedule",
      fireId: "fire",
      status: "succeeded",
    });
    await t.db.insert(messages).values([
      { channelId: "group", authorId: "a", authorKind: "bot", fireId: "fire", runId: "owner" },
      { channelId: "group", authorId: "b", authorKind: "bot", fireId: "fire", runId: "also" },
      { channelId: "group", authorId: "a", authorKind: "bot", runId: "retry" },
    ]);
    await usage.recordSelection({ messageId: "chosen", modelRef, ...tokens });
    const report = await usage.read({ period: "today" });
    assert.deepEqual(
      report.bots.map((b) => [b.id, b.runs, b.selections]),
      [
        ["a", 4, 0],
        ["b", 2, 0],
      ],
    );
    assert.deepEqual(report.routines, [
      {
        id: "gone",
        name: "月报",
        runs: 2,
        selections: 0,
        input: 20,
        output: 40,
        cacheRead: 60,
        cacheWrite: 80,
        estimatedUsd: 0.0006,
        uncovered: 0,
      },
    ]);
    assert.equal(report.total.runs, 6);
    assert.equal(report.total.selections, 1);
    assert.equal(report.total.input, 70);
    assert.equal(report.total.output, 140);
    assert.equal(report.total.cacheRead, 210);
    assert.equal(report.total.cacheWrite, 280);
    assert.equal(report.total.uncovered, 2);
    assert.ok(Math.abs(report.total.estimatedUsd! - 0.0015) < 1e-12);
    assert.equal(report.models.find((m) => m.id === modelRef)?.selections, 1);
    assert.equal(report.models.find((m) => m.id === undefined)?.name, "未记录模型");
    for (const m of report.models.filter((row) => row.id !== modelRef)) {
      assert.equal(m.uncovered, 1);
      assert.equal(m.estimatedUsd, undefined);
    }
    const one = await usage.read({ period: "today", botId: "b" });
    assert.deepEqual(
      one.bots,
      report.bots.filter((b) => b.id === "b"),
    );
    assert.equal(one.routines[0]?.runs, 1);
    assert.equal(one.total.runs, 2);
    assert.equal(one.total.selections, 0);
  });

  test("同一模型只有部分记录用到缺价项目，批量求和不截断成 32 位整数", async () => {
    const usage = await service("2034-06-20T12:00:00Z");
    const base = {
      modelRef: "usage/partial",
      input: 2_000_000_000,
      output: 0,
      cacheRead: 0,
      cacheWrite: 0,
    };
    await usage.recordSelection({ ...base, messageId: "first" });
    await usage.recordSelection({ ...base, messageId: "second", cacheRead: 1 });
    await usage.recordSelection({ ...base, messageId: "third", input: 0 });
    const report = await usage.read({ period: "today" });
    assert.equal(report.total.input, 4_000_000_000);
    assert.equal(report.total.uncovered, 2);
    assert.equal(report.total.estimatedUsd, 2_000);
  });

  test("例行任务按发生记录归属，改名后合并，未派发的漏跑不计次", async () => {
    const usage = await service("2035-06-01T12:00:00Z");
    const occurrence = {
      botId: "a",
      channelId: "group",
      routineId: "check",
      revision: 1,
      name: "每日核对",
      instruction: "这段指令不应出现在统计中",
      timezone: "Asia/Shanghai",
      via: "schedule" as const,
      status: "succeeded" as const,
    };
    await t.db.insert(routineOccurrences).values([
      { ...occurrence, fireId: "scheduled" },
      { ...occurrence, revision: 2, fireId: "made-up", name: "每日巡检", via: "makeup" },
      { ...occurrence, status: "missed", routineId: "skipped" },
    ]);
    const run = {
      channelId: "group",
      sessionId: "group",
      status: "succeeded" as const,
      inputTokens: 100,
    };
    await t.db.insert(runs).values([
      {
        ...run,
        botId: "a",
        fireId: "scheduled",
        modelRef,
        startedAt: new Date("2035-06-01T01:00:00Z"),
      },
      {
        ...run,
        botId: "b",
        fireId: "made-up",
        modelRef: "unknown/gone",
        startedAt: new Date("2035-06-01T02:00:00Z"),
      },
    ]);
    const report = await usage.read({ period: "month" });
    assert.deepEqual(report.routines, [{ ...report.total, id: "check", name: "每日巡检" }]);
    assert.equal(report.total.runs, 2);
    assert.equal(report.total.input, 200);
    assert.equal(report.total.uncovered, 1);
    assert.equal(report.total.estimatedUsd, 0.0001);
    assert.ok(!JSON.stringify(report).includes(occurrence.instruction));
  });
});
