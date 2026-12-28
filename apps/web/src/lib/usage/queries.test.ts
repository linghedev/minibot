/**
 * 用请求缓存核对团队、单个 Bot 和不同周期的数据隔离。只替换 HTTP，不依赖浏览器或真实后端。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { QueryClient } from "@tanstack/react-query";
import { briefingQueries } from "#lib/briefing/queries.ts";
import { saveUsageReminder, usageQueries } from "./queries.ts";

test("团队查询省略 Bot，切换周期或执行者时使用各自的查询结果", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const requests: URL[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    assert.equal(init.method, "GET");
    assert.ok(init.signal instanceof AbortSignal);
    const url = new URL(path, "http://localhost");
    requests.push(url);
    return Response.json({
      period: url.searchParams.get("period"),
      total: { runs: requests.length },
    });
  });
  const team = usageQueries.report({ period: "month", botId: undefined });
  const bot = usageQueries.report({ period: "month", botId: "b" });
  const week = usageQueries.report({ period: "week", botId: "b" });
  for (const query of [team, bot, week]) await client.fetchQuery(query);
  assert.deepEqual(
    requests.map((url) => [url.pathname, Object.fromEntries(url.searchParams)]),
    [
      ["/api/usage", { period: "month" }],
      ["/api/usage", { period: "month", botId: "b" }],
      ["/api/usage", { period: "week", botId: "b" }],
    ],
  );
  assert.deepEqual(
    [team, bot, week].map((query) => client.getQueryData(query.queryKey)?.total.runs),
    [1, 2, 3],
  );
});

test("提醒只在保存成功后写入团队和对应 Bot 的月度缓存，关闭时保留其他 Bot 的提醒", async (t) => {
  const client = new QueryClient();
  t.after(() => client.clear());
  const team = usageQueries.report({ period: "month" });
  const bot = usageQueries.report({ period: "month", botId: "b" });
  const today = usageQueries.report({ period: "today", botId: "b" });
  const other = { botId: "a", monthlyTokens: 150 };
  const reminder = { botId: "b", monthlyTokens: 300 };
  const close = { botId: "b", monthlyTokens: null };
  let offline = false;
  const saved: unknown[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, init: RequestInit) => {
    if (init.method === "GET")
      return Response.json({ reminders: path.includes("botId=") ? [] : [other] });
    assert.equal(path, "/api/usage/reminder");
    assert.equal(init.method, "PUT");
    if (offline) return Response.json({ error: "保存失败" }, { status: 500 });
    saved.push(JSON.parse(String(init.body)));
    return Response.json({ ok: true });
  });
  for (const query of [team, bot, today]) await client.fetchQuery(query);
  const brief = briefingQueries.list("member").queryKey;
  client.setQueryData(brief, {
    pending: [],
    activity: [],
    asOf: 0,
    timezone: "Asia/Shanghai",
    today: { succeeded: 0, partial: 0, failed: 0, running: 0, lost: 0 },
  });
  await saveUsageReminder(client, reminder);
  assert.equal(client.getQueryState(brief)?.isInvalidated, true);
  assert.deepEqual(client.getQueryData(team.queryKey)?.reminders, [other, reminder]);
  assert.deepEqual(client.getQueryData(bot.queryKey)?.reminders, [reminder]);
  assert.deepEqual(client.getQueryData(today.queryKey)?.reminders, []);
  offline = true;
  await assert.rejects(saveUsageReminder(client, close), /保存失败/);
  assert.deepEqual(client.getQueryData(bot.queryKey)?.reminders, [reminder]);
  offline = false;
  await saveUsageReminder(client, close);
  assert.deepEqual(saved, [reminder, close]);
  assert.deepEqual(client.getQueryData(team.queryKey)?.reminders, [other]);
  assert.deepEqual(client.getQueryData(bot.queryKey)?.reminders, []);
  assert.equal(client.getQueryState(team.queryKey)?.isInvalidated, true);
});
