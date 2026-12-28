/** 旧版 Runner 可能在通用工具步骤里留下设备副本。写入旧格式行后，用另一名成员核对历史与重试推送。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { jobSchema } from "@minibot/protocol";
import type { Bot, Invite, MessagePage, Part, ServerEvent } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { messages } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

describe("旧消息中的设备副本", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();
  test("重试保留公开步骤，数据库、新任务和发给同事的事件均不再带有设备文件名和原文", async (t) => {
    const app = await testDeps(database.db);
    const runner = await joinRunner(app.hub);
    const observer = new FakeSocket();
    t.after(async () => {
      observer.close();
      app.hub.stopJobs(app.hub.running().map((job) => job.id));
      runner.close();
      app.routines.stop();
      await app.runs.settled();
      await app.persist.settled();
    });
    await app.persist.settled();
    const owner = testClient(app.http);
    const peer = testClient(app.http);
    const password = "test-password";
    const setup = await owner.post("/api/setup", {
      name: "林",
      email: "lin@example.com",
      password,
    });
    assert.equal(setup.status, 200);
    const invite = await owner.post<Invite>("/api/invites");
    const joined = await peer.post("/api/invites/" + invite.body.token + "/accept", {
      name: "周",
      email: "zhou@example.com",
      password,
    });
    const session = await app.authenticate(joined.setCookie[0]!.split(";")[0]!);
    assert.ok(session);
    app.events.attach(observer.asWebSocket(), session);
    const bot = await owner.post<Bot>("/api/bots", { name: "资料助理", model: "faux/m" });
    const path = "/api/chats/" + bot.body.chatId + "/messages";
    const history = async () => (await peer.get<MessagePage>(path)).body.messages.at(-1)!;
    const lastJob = () => jobSchema.parse(runner.sent.findLast((event) => event.type === "job"));
    async function fail(jobId: string) {
      runner.receive({ type: "done", jobId, seq: 1, status: "failed", error: "中断" });
      await app.runs.settled();
    }
    assert.equal((await owner.post(path, { text: "核对资料" })).status, 200);
    const first = lastJob();
    await fail(first.jobId);
    const reply = await history();
    const byId = eq(messages.id, reply.id);
    const saved = async () =>
      (await database.db.select({ parts: messages.parts }).from(messages).where(byId))[0]!.parts;
    const copy = { kind: "tool", tool: "read", id: "private", state: "ok" } as const;
    const filename = "保密清单.csv";
    const marker = "测试订单-44217";
    const ordinary = { ...copy, id: "normal", target: "公开.csv", output: "普通读取" };
    const parts: Part[] = [
      { kind: "text", text: "上一次的回复" },
      { ...copy, target: "device/1/" + filename, output: marker },
      ordinary,
    ];
    await database.db.update(messages).set({ parts }).where(byId);
    assert.deepEqual((await history()).parts[1], { ...copy, target: "" });
    const retry = "/api/messages/" + reply.id + "/retry";
    observer.sent.length = 0;
    assert.equal((await owner.post(retry, { runId: first.jobId })).status, 200);
    const second = lastJob();
    assert.notEqual(second.jobId, first.jobId);
    const expected = [
      { ...copy, id: "previous:" + first.jobId + ":1", target: "" },
      { ...ordinary, id: "previous:" + first.jobId + ":2" },
      { kind: "retry", mode: "manual" },
    ];
    const events = observer.sent as ServerEvent[];
    const start = events.find((event) => event.type === "run" && event.messageId === reply.id);
    assert.ok(start?.type === "run");
    assert.deepEqual(start.retry, { previousRunId: first.jobId, parts: expected });
    assert.deepEqual(await saved(), expected);
    assert.deepEqual(app.hub.job(second.jobId)?.parts, expected);
    assert.deepEqual((await history()).parts, expected);
    await fail(second.jobId);
    assert.deepEqual((await saved()).slice(0, 3), expected);
    const shell = { ...copy, tool: "bash" as const };
    await database.db
      .update(messages)
      .set({ parts: [{ ...shell, target: "cat device/1/" + filename, output: marker }] })
      .where(byId);
    assert.deepEqual((await history()).parts, [{ ...shell, target: "" }]);
    const rejected = await owner.post(retry, { runId: second.jobId });
    assert.deepEqual([rejected.status, rejected.body], [409, { error: "请先核对已执行的操作" }]);
    for (const field of [filename, marker])
      assert.ok(!JSON.stringify([events, second]).includes(field));
  });
});
