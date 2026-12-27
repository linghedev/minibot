import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { REJECT_REASON } from "@minibot/protocol";
import type { Bot, ServerEvent } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, channels, machines, runs, settings } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";

// 接一条假的网页连接，收集发给网页的事件。
function watch(deps: TestDeps): ServerEvent[] {
  const page = new FakeSocket();
  deps.events.attach(page.asWebSocket(), {
    sessionId: "s1",
    member: { id: "u1", name: "老板", email: "boss@example.com" },
  });
  return page.sent;
}

const job = {
  machineId: "m2",
  sessionId: "t1",
  bot: { id: "b1", name: "备份助手", prompt: "" },
  model: { provider: "faux", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "hi",
};

// 这一组测试按顺序进行，共用一个库：前面连上的机器，后面接着用。还没有账号，所以不会自动建主机 Bot。
describe("runner 上报的内容写进数据库", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  const machine = async (id: string) =>
    (await t.db.select().from(machines).where(eq(machines.id, id)))[0];

  test("第一次连上时插入机器，名称用 runner 报的；发 changed 和上线事件", async () => {
    const deps = await testDeps(t.db);
    const seen = watch(deps);
    const before = Date.now();
    await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
      version: "1.0",
    });
    await deps.persist.settled();

    const row = (await machine("m2"))!;
    assert.deepEqual(
      [row.name, row.os, row.arch, row.runnerVersion, row.isHost],
      ["file-server", "linux", "x64", "1.0", false],
    );
    assert.ok(row.lastSeenAt.getTime() >= before);
    assert.deepEqual(seen, [
      { type: "changed", resource: "machines" },
      { type: "changed", resource: "bots" },
      { type: "machine", machineId: "m2", online: true, lastSeenAt: row.lastSeenAt.getTime() },
    ]);
  });

  test("再次连上只更新系统和版本，不覆盖成员改过的名称", async () => {
    await t.db.update(machines).set({ name: "文件服务器" }).where(eq(machines.id, "m2"));
    const deps = await testDeps(t.db);
    const seen = watch(deps);
    const over = { machineId: "m2", name: "file-server", host: false };
    await joinRunner(deps.hub, {
      ...over,
      os: "darwin",
      arch: "arm64",
      version: "1.1",
    });
    await deps.persist.settled();
    const row = (await machine("m2"))!;
    assert.deepEqual(
      [row.name, row.os, row.arch, row.runnerVersion],
      ["文件服务器", "darwin", "arm64", "1.1"],
    );
    assert.deepEqual(
      seen.map((e) => e.type),
      ["changed", "changed", "machine"],
    );

    // 机器属性不变时只发工作环境状态和上线事件。
    seen.length = 0;
    await joinRunner(deps.hub, {
      ...over,
      os: "darwin",
      arch: "arm64",
      version: "1.1",
    });
    await deps.persist.settled();
    assert.deepEqual(
      seen.map((e) => e.type),
      ["changed", "machine"],
    );
    assert.equal((await t.db.select().from(machines)).length, 1);
  });

  test("断开时更新最后在线时间，发下线事件", async () => {
    const deps = await testDeps(t.db);
    const runner = await joinRunner(deps.hub, { machineId: "m2", host: false });
    await deps.persist.settled();
    const connectedAt = (await machine("m2"))!.lastSeenAt.getTime();
    const seen = watch(deps);
    await new Promise((r) => setTimeout(r, 5));
    runner.close();
    await deps.persist.settled();
    const lastSeenAt = (await machine("m2"))!.lastSeenAt.getTime();
    assert.ok(lastSeenAt > connectedAt);
    assert.deepEqual(seen, [
      { type: "changed", resource: "bots" },
      { type: "machine", machineId: "m2", online: false, lastSeenAt },
    ]);
  });

  test("done 带回的 Bot 记忆和修改时间写进 bots 表，只通知 Bot 列表", async () => {
    const deps = await testDeps(t.db);
    await t.db.insert(bots).values({ id: "b1", name: "备份助手", machineId: "m2" });
    const runner = await joinRunner(deps.hub, { machineId: "m2", host: false });
    await deps.persist.settled();
    const seen = watch(deps);
    const before = Date.now();

    const jobId = deps.hub.startJob(job)!;
    runner.receive({
      type: "done",
      jobId,
      seq: 1,
      status: "succeeded",
      memory: "老板喜欢简短的回复",
    });
    await deps.persist.settled();

    const [bot] = await t.db.select().from(bots).where(eq(bots.id, "b1"));
    assert.equal(bot!.memory, "老板喜欢简短的回复");
    assert.ok(bot!.memoryUpdatedAt!.getTime() >= before);
    assert.deepEqual(seen, [{ type: "changed", resource: "bots" }]);

    // 没带记忆的 done 不改记忆，也不发事件；Bot 已经不在了的记忆直接丢掉。
    seen.length = 0;
    runner.receive({ type: "done", jobId: deps.hub.startJob(job)!, seq: 1, status: "failed" });
    const gone = deps.hub.startJob({ ...job, bot: { ...job.bot, id: "deleted" } })!;
    runner.receive({ type: "done", jobId: gone, seq: 1, status: "succeeded", memory: "x" });
    await deps.persist.settled();
    assert.deepEqual(seen, []);
  });

  test("同一工作环境并发运行的任务，正常报告仍按收到的先后写入", async () => {
    const deps = await testDeps(t.db);
    const runner = await joinRunner(deps.hub, { machineId: "m2", host: false });
    await deps.persist.settled();
    const first = deps.hub.startJob(job)!;
    const other = deps.hub.startJob({ ...job, sessionId: "另一个对话" })!;
    runner.receive({ type: "done", jobId: other, seq: 1, status: "succeeded", memory: "先完成" });
    runner.receive({ type: "done", jobId: first, seq: 1, status: "succeeded", memory: "后完成" });
    await deps.persist.settled();
    const [current] = await t.db.select().from(bots).where(eq(bots.id, job.bot.id));
    assert.equal(current!.memory, "后完成");
  });

  test("已经结束的任务补报的 Bot 记忆，只认执行这个任务的那台机器", async () => {
    const deps = await testDeps(t.db);
    await t.db.insert(machines).values({
      id: "late-a",
      name: "a",
      os: "linux",
      arch: "x64",
      runnerVersion: "1",
      credentialHash: "x",
    });
    await t.db.insert(machines).values({
      id: "late-b",
      name: "b",
      os: "linux",
      arch: "x64",
      runnerVersion: "1",
      credentialHash: "x",
    });
    await t.db
      .insert(bots)
      .values({ id: "late-bot", name: "迟到", machineId: "late-a", memory: "原来的" });
    const [chat] = await t.db.insert(channels).values({ botId: "late-bot" }).returning();
    await t.db.insert(runs).values({
      id: "late-run",
      memoryRevision: 0,
      channelId: chat!.id,
      sessionId: "s",
      botId: "late-bot",
      machineId: "late-a",
      status: "succeeded",
    });
    const memoryOf = async () =>
      (await t.db.select().from(bots).where(eq(bots.id, "late-bot")))[0]!.memory;
    deps.persist.lateMemory("late-run", "别的机器写的", "late-b");
    await deps.persist.settled();
    assert.equal(await memoryOf(), "原来的");
    deps.persist.lateMemory("late-run", "自己机器写的", "late-a");
    await deps.persist.settled();
    assert.equal(await memoryOf(), "自己机器写的");

    const restarted = await testDeps(t.db);
    const seen = watch(restarted);
    restarted.persist.lateMemory("late-run", "重复的旧补报", "late-a");
    await restarted.persist.settled();
    assert.equal(await memoryOf(), "自己机器写的");
    assert.deepEqual(seen, []);
  });

  test("主机数据目录丢失时拒绝新身份，保留原凭证和工作区供恢复", async () => {
    const deps = await testDeps(t.db);
    (await joinRunner(deps.hub, { machineId: "host-1", name: "主机" })).close();
    await deps.persist.settled();
    await t.db.update(machines).set({ name: "办公室服务器" }).where(eq(machines.id, "host-1"));
    await t.db.insert(bots).values({ id: "hb", name: "总管", machineId: "host-1" });
    await t.db.insert(channels).values({ botId: "hb" });
    const old = (await machine("host-1"))!;
    const web = testClient(deps.http);
    await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    const status = async () =>
      (await web.get<Bot[]>("/api/bots")).body.find((bot) => bot.id === "hb")!.workspace;
    assert.deepEqual(await status(), { id: "hb", status: "offline" });

    const seen = watch(deps);
    const rejected = await joinRunner(deps.hub, { machineId: "host-2", name: "主机" });
    await deps.persist.settled();

    assert.equal(rejected.closed?.reason, REJECT_REASON.hostRecovery);
    assert.equal(await machine("host-2"), undefined);
    assert.deepEqual(await machine("host-1"), { ...old, workspace: false });
    const [bot] = await t.db.select().from(bots).where(eq(bots.id, "hb"));
    assert.equal(bot!.machineId, "host-1");
    assert.equal((await t.db.select().from(channels).where(eq(channels.botId, "hb"))).length, 1);
    // 别的机器和它上面的 Bot 不受影响。
    assert.equal((await machine("m2"))!.isHost, false);
    assert.equal((await t.db.select().from(bots).where(eq(bots.id, "b1")))[0]!.machineId, "m2");
    assert.deepEqual(seen, [
      { type: "changed", resource: "machines" },
      { type: "changed", resource: "bots" },
    ]);
    assert.deepEqual(await status(), { id: "hb", status: "confirm" });
    const waiting = await web.post<Bot>("/api/bots", { name: "待分配", prompt: "" });
    assert.deepEqual(waiting.body.workspace, { id: waiting.body.id, status: "unavailable" });
    await joinRunner(deps.hub, { machineId: "host-1" });
    await deps.persist.settled();
    assert.deepEqual(await status(), { id: "hb", status: "ready" });
    assert.equal((await machine("host-1"))!.credentialHash, old.credentialHash);
    const assigned = (await web.get<Bot[]>("/api/bots")).body.find(
      (candidate) => candidate.id === waiting.body.id,
    );
    assert.equal(assigned?.machineId, "host-1");
  });

  test("写库失败只打印，不抛出，也不耽误后面的写入", async () => {
    const deps = await testDeps(t.db);
    const logged: unknown[] = [];
    const original = console.error;
    console.error = (...args) => logged.push(args);
    try {
      // 系统名称里有 PostgreSQL 的文本存不了的 0 字节，这一条会被数据库拒绝。
      const runner = await joinRunner(deps.hub, { machineId: "m3", host: false, os: "坏\0的" });
      assert.deepEqual(runner.sent[0].acked, {});
      await joinRunner(deps.hub, { machineId: "m4", host: false, name: "db-01" });
      await deps.persist.settled();
    } finally {
      console.error = original;
    }
    // 加入时登记的那一行去掉了 0 字节；连上之后按原样更新系统名称的那一次失败了。
    assert.equal(logged.length, 1);
    assert.equal((await machine("m3"))?.os, "坏的");
    assert.equal((await machine("m4"))?.name, "db-01");
    assert.ok(deps.hub.isOnline("m3"));
    assert.equal((await t.db.select().from(settings))[0]!.hostBotCreated, true);
  });
});
