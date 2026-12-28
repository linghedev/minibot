/** 通过网页接入、假 runner 与检查接口验证对话读取和提醒，网络边界外不调用真实提供方。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Job, Result } from "@minibot/protocol";
import type { Bot, ImApp, MessagePage, Routine, RoutineCheckResult } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("业务读取和监控的对话契约", { skip: skipWithoutDatabase }, () => {
  const dbs = useTestDatabase();
  test("同一对话从未接入到读取、建监控和满 30 条提醒一次，断开后不再读取", async (context) => {
    const app = await testDeps(dbs.db, {
      clock: { now: () => Date.parse("2026-12-12T12:00Z"), setTimer: () => () => {} },
      imConnect: async () => ({
        identity: "cli_test",
        name: "测试应用",
        listen: async (receiver) => receiver.state(true),
        send: async () => assert.fail("不能外发"),
        download: async () => assert.fail("不能下载"),
      }),
    });
    context.after(async () => {
      app.routines.stop();
      await app.runs.settled();
      await app.routines.settled();
      await app.im.close();
    });
    const web = testClient(app.http);
    const host = await joinRunner(app.hub);
    await app.persist.settled();
    await web.post("/api/setup", {
      name: "小王",
      email: "test@example.com",
      password: "correct horse",
    });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    const path = "/api/chats/" + bot.chatId + "/messages";
    await web.post(path, { text: "帮我盯着报名表，满 30 条提醒" });
    const jobs = (): Job[] => host.sent.filter((m) => m.type === "job");
    const jobId = jobs()[0]!.jobId;
    let count = 29;
    const network = context.mock.method(
      globalThis,
      "fetch",
      async (url: URL, init: RequestInit) => {
        assert.equal(url.origin, "https://open.feishu.cn");
        assert.equal(init.redirect, "manual");
        if (url.pathname.endsWith("/tenant_access_token/internal")) {
          assert.equal(init.method, "POST");
          assert.deepEqual(JSON.parse(String(init.body)), {
            app_id: "cli_test",
            app_secret: "sample-credential",
          });
          return Response.json({ code: 0, tenant_access_token: "sample-access", expire: 7200 });
        }
        assert.equal(init.method ?? "GET", "GET");
        assert.equal(new Headers(init.headers).get("Authorization"), "Bearer sample-access");
        assert.equal(url.pathname, "/open-apis/bitable/v1/apps/baseA/tables/tblA/records");
        const size = Number(url.searchParams.get("page_size"));
        assert.ok(size === 1 || size === 100);
        assert.ok(!url.searchParams.has("page_token"));
        return Response.json({
          code: 0,
          data: {
            has_more: count > size,
            ...(count > size && { page_token: "opaque" }),
            total: count,
            items: Array.from({ length: Math.min(count, size) }, (_, i) => ({
              record_id: "rec" + i,
              fields: {
                姓名: "模拟姓名",
                备注: "sample-credential sample-access https://download.example/?signature=hidden",
              },
            })),
          },
        });
      },
    );
    let seq = 0;
    async function call(tool: string, args: unknown): Promise<Result> {
      const callId = "c" + ++seq;
      host.receive({ type: "call", jobId, callId, tool, args });
      for (let i = 0; i < 400; i++) {
        const found = host.sent.find((m) => m.type === "result" && m.callId === callId);
        if (found) return found;
        await delay(10);
      }
      assert.fail("没有等到工具结果");
    }
    const source = { kind: "feishu_table", baseId: "baseA", tableId: "tblA" };
    const before = await call("source_read", { source });
    assert.equal(before.ok, false);
    assert.match(before.error, /尚未接入飞书/);
    assert.equal(network.mock.callCount(), 0);
    const connect = () =>
      web.post<ImApp>("/api/im/bots/" + bot.id, {
        platform: "feishu",
        appId: "cli_test",
        secret: "sample-credential",
      });
    const login = await connect();
    assert.equal(login.status, 200);
    host.receive({
      type: "event",
      jobId,
      seq: 1,
      event: { kind: "tool_start", id: "read", name: "source_read", args: { source } },
    });
    const result = await call("source_read", { source });
    assert.equal(result.ok, true);
    assert.match(result.content, /"count":29/);
    assert.match(result.content, /模拟姓名/);
    assert.doesNotMatch(result.content, /sample-credential|sample-access|signature=|hidden/);
    host.receive({
      type: "event",
      jobId,
      seq: 2,
      event: { kind: "tool_end", id: "read", ok: true, output: result.content },
    });
    const watch = { source, condition: { kind: "gte", field: "count", value: 30 } };
    const created = await call("routine", {
      action: "create",
      name: "报名提醒",
      instruction: "只在原对话告诉我报名人数",
      schedule: { cron: "*/15 * * * *" },
      webhook: false,
      watch,
    });
    assert.equal(created.ok, true);
    await app.routines.settled();
    const [routine] = (await web.get<Routine[]>("/api/bots/" + bot.id + "/routines")).body;
    assert.deepEqual(routine?.watch, watch);
    assert.ok(routine?.watchState?.baselineAt);
    assert.equal(jobs().length, 1);
    host.receive({ type: "done", jobId, seq: 3, status: "succeeded" });
    await app.runs.settled();
    const page = async () => (await web.get<MessagePage>(path)).body.messages;
    assert.doesNotMatch(JSON.stringify(await page()), /模拟姓名|sample-credential|sample-access/);
    const check = async () =>
      (await web.post<RoutineCheckResult>("/api/routines/" + routine!.id + "/check")).body;
    count = 30;
    assert.equal((await check()).kind, "notify");
    assert.equal(jobs().length, 2);
    const job = jobs()[1]!;
    assert.equal(job.bot.id, bot.id);
    assert.match(job.prompt, /29 变为 30/);
    assert.match(job.prompt, /只在原对话/);
    assert.doesNotMatch(job.prompt, /模拟姓名|sample-credential|sample-access/);
    assert.match(JSON.stringify(await page()), /29 变为 30/);
    host.receive({ type: "done", jobId: job.jobId, seq: 1, status: "succeeded" });
    await app.runs.settled();
    await app.routines.settled();
    assert.deepEqual(await check(), { kind: "quiet" });
    assert.equal(jobs().length, 2);
    const reads = network.mock.callCount();
    await web.delete("/api/im/apps/" + login.body.id);
    assert.equal((await check()).kind, "failure");
    const ongoing = await check();
    assert.equal(ongoing.kind, "quiet");
    assert.match(ongoing.error!, /尚未接入飞书/);
    assert.equal(jobs().length, 3);
    assert.equal(network.mock.callCount(), reads);
    const failure = jobs()[2]!;
    const task = failure.prompt.split("【这次的消息】").at(-1)!;
    assert.match(task, /尚未接入飞书/);
    assert.doesNotMatch(task, /只在原对话告诉我报名人数/);
    assert.doesNotMatch(failure.prompt, /sample-credential|sample-access/);
    host.receive({ type: "done", jobId: failure.jobId, seq: 1, status: "succeeded" });
    await app.runs.settled();
    await app.routines.settled();
    const [failed] = await app.routines.outstanding();
    assert.equal(failed?.status, "failed");
    const toggle = async (enabled: boolean) => {
      await app.routines.setEnabled(routine!.id, enabled, "");
      await app.routines.settled();
    };
    await toggle(false);
    await toggle(true);
    assert.deepEqual(await app.routines.outstanding(), [failed]);
    await toggle(false);
    assert.equal((await connect()).status, 200);
    await toggle(true);
    assert.deepEqual(await app.routines.outstanding(), []);
    assert.equal(jobs().length, 3);
    const history = await app.routines.history(bot.id);
    assert.equal(history.items.find((item) => item.id === failed!.id)?.status, "failed");
  });
});
