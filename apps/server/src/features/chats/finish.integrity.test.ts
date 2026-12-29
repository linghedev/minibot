/** 在真实事务中控制最后一步的写入，验证网页、任务监听和重试接口看到同一个结果。 */
import assert from "node:assert/strict";
import { before, after, describe, test } from "node:test";
import type { Bot, MessagePage, ServerEvent } from "@minibot/protocol/api";
import { eq, sql } from "drizzle-orm";
import { messages, settings } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

describe("任务的最终回复", { skip: skipWithoutDatabase }, () => {
  // 先登记断线清理，确保连接关闭时的最后一次写入早于测试库销毁。
  after(async () => {
    page.close();
    host.close();
    await app.runs.settled();
    await app.persist.settled();
  });
  const t = useTestDatabase();
  let app: TestDeps, web: ReturnType<typeof testClient>, host: FakeSocket, path: string;
  const page = new FakeSocket();
  const ended = new Map<string, string>();
  const last = async () => (await web.get<MessagePage>(path)).body.messages.at(-1)!;
  const jobs = () => host.sent.filter((m) => m.type === "job");
  const confirmed = (id: string) => host.sent.some((m) => m.type === "ack" && m.jobId === id);
  const terminal = (id: string) =>
    (page.sent as ServerEvent[]).flatMap((e) =>
      e.type === "run" && e.run.id === id && e.run.endedAt !== undefined ? [e.run] : [],
    );
  before(async () => {
    app = await testDeps(t.db);
    app.runs.onEnded((run) => ended.set(run.id, run.status));
    web = testClient(app.http);
    host = await joinRunner(app.hub);
    await app.persist.settled();
    const setup = await web.post("/api/setup", {
      name: "测试成员",
      email: "member@example.test",
      password: "test user account",
    });
    const member = await app.authenticate(setup.setCookie[0]!.split(";")[0]!);
    app.events.attach(page.asWebSocket(), member!);
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body;
    path = "/api/chats/" + bot!.chatId + "/messages";
  });
  function finish(jobId: string, status: string) {
    host.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text: "测试终稿" } });
    host.receive({ type: "done", jobId, seq: 2, status });
  }
  test("事务提交之前保留正文，页面和通知不提前报告成功", async () => {
    await web.post(path, { text: "核对完成状态" });
    const { jobId } = jobs().at(-1)!;
    await t.db.transaction(async (tx) => {
      await tx.select().from(messages).where(eq(messages.runId, jobId)).for("update");
      finish(jobId, "succeeded");
      assert.equal(confirmed(jobId), false);
      host.receive({ type: "done", jobId, seq: 2, status: "succeeded" });
      const current = await last();
      assert.equal(confirmed(jobId), false);
      assert.deepEqual(current.parts, [{ kind: "text", text: "测试终稿" }]);
      assert.equal(current.run?.status, "running");
      assert.equal(current.run?.endedAt, undefined);
      assert.deepEqual(terminal(jobId), []);
    });
    await app.runs.settled();
    const reply = await last();
    assert.equal(reply.run?.status, "succeeded");
    assert.equal(reply.run.resultUnsaved, undefined);
    assert.deepEqual(terminal(jobId), [reply.run]);
    assert.equal(ended.get(jobId), "succeeded");
    assert.equal(confirmed(jobId), true);
  });
  test("提交成功但丢失数据库回执时，保留已写入的回复和成功状态", async (ctx) => {
    await web.post(path, { text: "确认写入结果" });
    const { jobId } = jobs().at(-1)!;
    const transaction = t.db.transaction.bind(t.db);
    ctx.mock.method(
      t.db,
      "transaction",
      async (...args: Parameters<typeof transaction>) => {
        await transaction(...args);
        throw new Error("没有收到提交回执");
      },
      { times: 1 },
    );
    const errors = ctx.mock.method(console, "error", () => {});
    finish(jobId, "succeeded");
    await app.runs.settled();
    const reply = await last();
    assert.equal(errors.mock.callCount(), 1);
    assert.equal(reply.run?.status, "succeeded");
    assert.equal(reply.run.resultUnsaved, undefined);
    assert.deepEqual(reply.parts, [{ kind: "text", text: "测试终稿" }]);
    assert.deepEqual(terminal(jobId), [reply.run]);
    assert.equal(ended.get(jobId), "succeeded");
    assert.equal(confirmed(jobId), true);
  });
  for (const [status, prior] of [
    ["succeeded", false],
    ["succeeded", true],
    ["partial", true],
    ["failed", true],
    ["cancelled", true],
  ] as const) {
    test(`最终写入失败时报告记录不完整，拒绝直接重试（${status}，${prior ? "有" : "无"}旧片段）`, async (ctx) => {
      await web.post(path, { text: "生成报告" });
      const { jobId } = jobs().at(-1)!;
      const parts = prior ? [{ kind: "text" as const, text: "中途估算" }] : [];
      await t.db.update(messages).set({ parts }).where(eq(messages.runId, jobId));
      await t.db.execute(
        sql`alter table messages add constraint reject_final check (parts::text not like '%测试终稿%') not valid`,
      );
      const errors = ctx.mock.method(console, "error", () => {});
      try {
        finish(jobId, status);
        await app.runs.settled();
        assert.equal(errors.mock.callCount(), 1);
      } finally {
        await t.db.execute(sql`alter table messages drop constraint reject_final`);
      }
      const reply = await last();
      const expected = status === "cancelled" ? "cancelled" : "failed";
      assert.deepEqual(reply.parts, parts);
      assert.equal(reply.run?.status, expected);
      assert.equal(reply.run.resultUnsaved, true);
      assert.equal(ended.get(jobId), expected);
      assert.equal(confirmed(jobId), true);
      const events = terminal(jobId);
      assert.ok(!events.some((e) => e.status === "succeeded" || e.status === "partial"));
      assert.deepEqual(events.at(-1), reply.run);
      const count = jobs().length;
      const response = await web.post("/api/messages/" + reply.id + "/retry", { runId: jobId });
      assert.equal(response.status, 409);
      assert.deepEqual(response.body, { error: "请先核对已执行的操作" });
      assert.equal(jobs().length, count);
    });
  }
  for (const recover of ["停止", "重启"] as const) {
    test(`连失败标记也没写入时不发回执，${recover}后仍须核对操作`, async (ctx) => {
      await web.post(path, { text: "生成报告" });
      const { jobId } = jobs().at(-1)!;
      await t.db.execute(
        sql`alter table runs add constraint reject_ending check (status = 'running') not valid`,
      );
      ctx.mock.method(console, "error", () => {});
      try {
        finish(jobId, "succeeded");
        await app.runs.settled();
        assert.equal(terminal(jobId).at(-1)?.status, "failed");
        assert.equal(terminal(jobId).at(-1)?.resultUnsaved, true);
        assert.equal(confirmed(jobId), false);
        assert.equal(ended.has(jobId), false);
      } finally {
        await t.db.execute(sql`alter table runs drop constraint reject_ending`);
      }
      if (recover === "停止") await web.post("/api/runs/" + jobId + "/stop");
      else assert.equal(await app.runs.recover(), 1);
      const reply = await last();
      assert.equal(reply.run?.status, recover === "停止" ? "cancelled" : "failed");
      assert.equal(reply.run.resultUnsaved, true);
      const count = jobs().length;
      const response = await web.post("/api/messages/" + reply.id + "/retry", { runId: jobId });
      assert.equal(response.status, 409);
      assert.deepEqual(response.body, { error: "请先核对已执行的操作" });
      assert.equal(jobs().length, count);
    });
  }
});
