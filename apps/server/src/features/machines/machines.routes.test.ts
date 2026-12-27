import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { REJECT_CODE, REJECT_REASON } from "@minibot/protocol";
import type { Bot, Chat, Machine } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, channels, machines, routines, runs } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

// 这一组测试按顺序进行，共用一套依赖：主机 m1 和 file-server（m2）在第一个测试里连上，后面接着用。
describe("机器的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let fileServer: FakeSocket;
  const events: unknown[] = [];
  const list = async () => (await web.get<Machine[]>("/api/machines")).body;
  const run = (
    botId: string,
    channelId: string,
    machineId: string,
    status: "running" | "failed",
    at: number,
  ) =>
    t.db
      .insert(runs)
      .values({ botId, channelId, machineId, sessionId: "s", status, startedAt: new Date(at) });

  test("没登录都是 401", async () => {
    deps = await testDeps(t.db);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    page.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/machines"),
      await web.patch("/api/machines/m1", { name: "x" }),
      await web.delete("/api/machines/m1"),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    await web.post("/api/setup", boss);
    assert.deepEqual(await list(), []);
  });

  test("列表：主机排第一，在线以 hub 为准，只返回机器信息和任务状态", async () => {
    // 先连上的是 file-server，主机后连上，列表里主机仍然排第一。
    fileServer = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "file-server",
      host: false,
      os: "linux",
      arch: "arm64",
      version: "1.2.3",
    });
    (await joinRunner(deps.hub, { machineId: "m3", name: "db-01", host: false })).close();
    await joinRunner(deps.hub);
    await deps.persist.settled();

    const all = await list();
    assert.deepEqual(
      all.map((m) => [m.id, m.name, m.isHost, m.online, m.running]),
      [
        ["m1", "主机", true, true, 0],
        ["m2", "file-server", false, true, 0],
        ["m3", "db-01", false, false, 0],
      ],
    );
    const { lastSeenAt, ...rest } = all[1]!;
    assert.deepEqual(rest, {
      id: "m2",
      name: "file-server",
      online: true,
      isHost: false,
      workspace: true,
      os: "linux",
      arch: "arm64",
      runnerVersion: "1.2.3",
      running: 0,
    });
    assert.ok(Math.abs(Date.now() - lastSeenAt) < 60_000);
    assert.ok(!("lastRun" in all[1]!));
  });

  test("running 是 hub 里这台机器上执行中的任务数；lastRun 是最近开始的一次任务", async () => {
    const created = await web.post<Bot>("/api/bots", {
      machineId: "m2",
      name: "备份助手",
      prompt: "",
    });
    const bot = created.body;
    const offline = (
      await web.post<Bot>("/api/bots", { machineId: "m3", name: "db-01", prompt: "" })
    ).body;
    const job = {
      machineId: "m2",
      sessionId: bot.chatId,
      bot: { id: bot.id, name: bot.name, prompt: "" },
      model: { provider: "faux", id: "m", contextWindow: 1000 },
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "hi",
    };
    const first = deps.hub.startJob(job)!;
    deps.hub.startJob({ ...job, sessionId: "另一个对话" });
    assert.equal((await list())[1]!.running, 2);
    fileServer.receive({ type: "done", jobId: first, seq: 1, status: "succeeded" });
    assert.equal((await list())[1]!.running, 1);

    // 任务的落库还没做，这里直接往 runs 表写几行来检查查询。
    await run(bot.id, bot.chatId, "m2", "failed", 1000);
    await run(bot.id, bot.chatId, "m2", "running", 3000);
    await run(bot.id, bot.chatId, "m2", "failed", 2000);
    await run(offline.id, offline.chatId, "m3", "running", 5000);
    // 任务按执行时所在的机器算：Bot 后来换到别的机器上，这次任务仍然算在 m2 上（D1）。
    await run(offline.id, offline.chatId, "m2", "failed", 2500);
    const all = await list();
    assert.equal(all[0]!.lastRun, undefined);
    assert.deepEqual(all[1]!.lastRun, { status: "running", at: 3000 });
    // 机器不在线时，还在执行中的任务显示成失联。
    assert.deepEqual(all[2]!.lastRun, { status: "lost", at: 5000 });
  });

  test("改名：校验名称，不存在的机器 404，成功后发 changed", async () => {
    const cases: [unknown, string][] = [
      [{}, "请填写名称"],
      [{ name: "   " }, "请填写名称"],
      [{ name: "长".repeat(41) }, "名称不能超过 40 个字符"],
    ];
    for (const [body, error] of cases) {
      const res = await web.patch("/api/machines/m2", body);
      assert.deepEqual([res.status, res.body], [400, { error }]);
    }
    const missing = await web.patch("/api/machines/no-such", { name: "x" });
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这台机器" }]);

    events.length = 0;
    const res = await web.patch<Machine>("/api/machines/m2", { name: " 文件服务器 " });
    assert.equal(res.status, 200);
    assert.deepEqual([res.body.id, res.body.name, res.body.online], ["m2", "文件服务器", true]);
    assert.deepEqual(events, [{ type: "changed", resource: "machines" }]);
    // 主机也可以改名；runner 重连时报的还是原来的名字，不会盖回去。
    assert.equal((await web.patch("/api/machines/m1", { name: "办公室服务器" })).status, 200);
    await joinRunner(deps.hub);
    await deps.persist.settled();
    assert.equal((await list())[0]!.name, "办公室服务器");
  });

  test("主机不能移除，不存在的机器 404", async () => {
    const host = await web.delete("/api/machines/m1");
    assert.deepEqual(
      [host.status, host.body],
      [409, { error: "主机是 server 自己这台机器，不能移除" }],
    );
    const missing = await web.delete("/api/machines/no-such");
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这台机器" }]);
    assert.equal((await list()).length, 3);
  });

  test("移除一台还连着的机器：连接被拒绝码断开，上面的 Bot 待确认，对话、任务、例行任务都留着；之后不会自己再出现", async () => {
    const [bot] = await t.db.select().from(bots).where(eq(bots.machineId, "m2"));
    const [chat] = await t.db.select().from(channels).where(eq(channels.botId, bot!.id));
    await t.db.insert(routines).values({
      botId: bot!.id,
      name: "巡检",
      instruction: "查磁盘",
      cron: "0 9 * * 1-5",
      channelId: chat!.id,
    });
    const stillRunning = deps.hub.running().find((job) => job.machineId === "m2")!;

    events.length = 0;
    const res = await web.delete("/api/machines/m2");
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.equal(fileServer.closed?.code, REJECT_CODE);
    assert.equal(fileServer.closed!.reason, REJECT_REASON.removed);
    assert.ok(!deps.hub.isOnline("m2"));
    // 上面执行中的任务立即结束，不再留在 hub 里。
    assert.equal(deps.hub.job(stillRunning.id), undefined);
    assert.deepEqual(events, [
      { type: "changed", resource: "machines" },
      { type: "changed", resource: "bots" },
    ]);

    await deps.persist.settled();
    assert.deepEqual(
      (await list()).map((m) => m.id),
      ["m1", "m3"],
    );
    assert.deepEqual(await t.db.select().from(bots).where(eq(bots.machineId, "m2")), []);
    const [kept] = await t.db.select().from(bots).where(eq(bots.id, bot!.id));
    assert.equal(kept!.machineId, null);
    const shown = (await web.get<Bot[]>("/api/bots")).body.find((b) => b.id === bot!.id)!;
    assert.ok(!("machineId" in shown));
    assert.deepEqual(shown.workspace, { id: bot!.id, status: "confirm" });
    assert.equal((await t.db.select().from(routines)).length, 1);
    const chats = (await web.get<Chat[]>("/api/chats")).body;
    assert.ok(chats.some((c) => c.id === chat!.id));

    // 它的机器凭证作废了：那个 runner 再连被拒绝，表里不会多出它来。
    const stale = await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    assert.deepEqual(stale.closed, { code: REJECT_CODE, reason: REJECT_REASON.unknown });
    assert.ok(!deps.hub.isOnline("m2"));
    // 从新目录以新身份登记，不能自动接管原来同名机器上的 Bot。
    await joinRunner(deps.hub, { machineId: "m2-new", name: "file-server", host: false });
    await deps.persist.settled();
    assert.deepEqual(
      (await list()).map((m) => m.id),
      ["m1", "m3", "m2-new"],
    );
    const back = (await list()).find((m) => m.id === "m2-new")!;
    assert.deepEqual([back.name, back.online, back.running], ["file-server", true, 0]);
    assert.deepEqual(await t.db.select().from(bots).where(eq(bots.machineId, "m2-new")), []);
  });

  test("移除时这台机器的 hello 还没写完：等它写完再删，不会删掉之后又被写回来", async () => {
    await joinRunner(deps.hub, { machineId: "m5", name: "web-01", host: false });
    await deps.persist.settled();
    // 重连的 hello 刚排进队列，还没写库，这时移除。
    const again = await joinRunner(deps.hub, { machineId: "m5", name: "web-01", host: false });
    const res = await web.delete("/api/machines/m5");
    assert.equal(res.status, 200);
    assert.equal(again.closed?.code, REJECT_CODE);
    await deps.persist.settled();
    assert.deepEqual(await t.db.select().from(machines).where(eq(machines.id, "m5")), []);
  });

  test("移除一台离线、上面没有 Bot 的机器，只发 machines 的 changed", async () => {
    (await joinRunner(deps.hub, { machineId: "m6", name: "空机器", host: false })).close();
    await deps.persist.settled();
    events.length = 0;
    assert.equal((await web.delete("/api/machines/m6")).status, 200);
    assert.deepEqual(events, [{ type: "changed", resource: "machines" }]);
  });
});
