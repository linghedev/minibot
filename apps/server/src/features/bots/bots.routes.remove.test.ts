/** 用真实的交接事务和两次删除请求，确认删除不会漏掉已经开始派发的任务。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Job } from "@minibot/protocol";
import { type Bot, type Chat, type MessagePage, messageText } from "@minibot/protocol/api";
import { sql } from "drizzle-orm";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

async function until(ready: () => boolean | Promise<boolean>, waiting: string) {
  const deadline = Date.now() + 15_000;
  while (!(await ready())) {
    assert.ok(Date.now() < deadline, waiting);
    await delay(5);
  }
}

describe("删除正在接收任务的 Bot", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test(
    "交接提交后才停止普通和独立任务，并发删除只有一次成功，清理连接时已释放派发锁",
    { timeout: 60_000 },
    async (ctx) => {
      const deps = await testDeps(t.db);
      const runner = await joinRunner(deps.hub);
      await deps.persist.settled();
      const web = testClient(deps.http);
      await web.post("/api/setup", {
        name: "小周",
        email: "zhou@example.test",
        password: "correct horse",
      });
      await web.patch("/api/settings", { defaultModel: "faux/m" });
      const editor = (await web.get<Bot[]>("/api/bots")).body[0]!;
      const sales = (await web.post<Bot>("/api/bots", { name: "销售" })).body;
      const chat = (await web.post<Chat>("/api/chats", { name: "春季上新" })).body;
      const path = `/api/chats/${chat.id}/messages`;
      const jobs = () => runner.sent.filter((item): item is Job => item.type === "job");
      const page = async () => (await web.get<MessagePage>(path)).body.messages;
      ctx.after(async () => {
        deps.hub.stopJobs(deps.hub.running().map((job) => job.id));
        await deps.runs.settled();
        await deps.runs.exclusive(async () => {});
        await deps.persist.settled();
      });

      assert.equal((await web.post(path, { text: "@销售 整理销量" })).status, 200);
      const ordinary = jobs()[0]!;
      runner.receive({
        type: "event",
        jobId: ordinary.jobId,
        seq: 1,
        event: { kind: "text", text: "上周共销售一百件" },
      });
      assert.equal((await web.post(path, { text: `@${editor.name} 请再找销售核实` })).status, 200);
      const parent = jobs()[1]!;
      const toolCallId = randomUUID();
      const callId = randomUUID();
      const args = { text: "请复核上周销量", reportBack: true };
      runner.receive({
        type: "event",
        jobId: parent.jobId,
        seq: 1,
        event: {
          kind: "tool_start",
          name: "message_bot",
          id: toolCallId,
          args: { bot: sales.name, ...args },
        },
      });
      const remove = ctx.mock.method(deps.bots, "remove");
      const prune = deps.connections.prune;
      const cleanup = ctx.mock.method(deps.connections, "prune", () => deps.runs.exclusive(prune));
      const ended: string[] = [];
      deps.runs.onEnded((run) => {
        if (run.botId === sales.id && run.status === "cancelled")
          void deps.runs.exclusive(async () => {
            ended.push(run.id);
          });
      });

      // 交接记录在任务和回复之后写。此时事务已引用目标 Bot，hub 尚未登记接收任务。
      const requests = await t.db.transaction(async (tx) => {
        await tx.execute(sql`lock table handoffs in share mode`);
        runner.receive({
          type: "call",
          tool: "message_bot",
          jobId: parent.jobId,
          callId,
          args: { botId: sales.id, toolCallId, ...args },
        });
        await until(
          async () =>
            (
              await t.db.execute(sql`
        select 1 from pg_locks
        where database = (select oid from pg_database where datname = current_database())
          and relation = 'handoffs'::regclass and mode = 'RowExclusiveLock' and not granted
      `)
            ).length > 0,
          "未等到交接事务写入记录",
        );
        assert.equal(jobs().length, 2);
        const deletions = [
          web.delete("/api/bots/" + sales.id),
          web.delete("/api/bots/" + sales.id),
        ];
        await until(() => remove.mock.callCount() === 2, "删除请求还未进入服务层");
        return deletions;
      });
      const responses = (await Promise.all(requests)).toSorted((a, b) => a.status - b.status);
      await deps.runs.exclusive(async () => {});
      const child = jobs()[2]!;
      assert.equal(child.bot.id, sales.id);
      assert.equal(child.independent, true);
      assert.equal(
        deps.hub.running().some((job) => job.botId === sales.id),
        false,
      );
      assert.deepEqual(
        responses.map(({ status, body }) => [status, body]),
        [
          [200, { ok: true }],
          [404, { error: "没有这个 Bot" }],
        ],
      );
      assert.equal(cleanup.mock.callCount(), 1);
      assert.deepEqual(ended.toSorted(), [ordinary.jobId, child.jobId].toSorted());
      for (const job of [ordinary, child]) {
        assert.ok(runner.sent.some((item) => item.type === "abort" && item.jobId === job.jobId));
        assert.equal(deps.hub.job(job.jobId), undefined);
        assert.equal(deps.hub.jobByToken(job.token), undefined);
      }
      assert.ok(deps.hub.job(parent.jobId));
      assert.ok(
        (await page()).some(
          (message) =>
            message.author.id === sales.id && messageText(message) === "上周共销售一百件",
        ),
      );
      runner.receive({
        type: "event",
        jobId: parent.jobId,
        seq: 2,
        event: { kind: "tool_end", id: toolCallId, ok: true, output: "已发出" },
      });
      runner.receive({ type: "done", jobId: parent.jobId, seq: 3, status: "succeeded" });
      await deps.runs.settled();
      await deps.runs.exclusive(async () => {});
      assert.equal(jobs().length, 3);
      assert.match(messageText((await page()).at(-1)!), /协作未跟进/);
    },
  );
});
