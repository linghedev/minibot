import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, channels, messages, routines, runs } from "#core/db/schema/index.ts";
import { joinRunner, FakeSocket } from "#testing/runner.ts";
import { loginableProvider } from "#testing/models.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

// 这一组测试按顺序进行，共用一套依赖。主机 m1 连上并建好账号后，已经有一个自动建的「团队助手」Bot。
describe("Bot 的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let runner: FakeSocket;
  const events: unknown[] = [];
  const list = async () => (await web.get<Bot[]>("/api/bots")).body;
  const create = (body: Record<string, unknown>) =>
    web.post<Bot>("/api/bots", { machineId: "m1", prompt: "", ...body });

  test("没登录都是 401", async () => {
    deps = await testDeps(t.db);
    // 一个没有接入的 provider：它的模型在目录里，但不能选。
    deps.models.registerNativeProvider(
      loginableProvider({
        id: "offline",
        name: "Offline",
        models: ["o1"],
        envVar: "MINIBOT_TEST_OFFLINE_KEY",
      }),
    );
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    page.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/bots"),
      await web.post("/api/bots", { machineId: "m1", name: "x", prompt: "" }),
      await web.patch("/api/bots/b", { name: "x" }),
      await web.delete("/api/bots/b"),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    runner = await joinRunner(deps.hub);
    await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    await web.post("/api/setup", boss);
  });

  test("新建：同时建好它自己的对话，发 bots 和 chats 的 changed", async () => {
    events.length = 0;
    const res = await create({
      machineId: "m2",
      name: " 备份助手 ",
      prompt: " 专管备份脚本 ",
      model: "faux/m",
    });
    assert.equal(res.status, 200);
    const { id, chatId, ...rest } = res.body;
    assert.deepEqual(rest, {
      name: "备份助手",
      machineId: "m2",
      workspace: { id, status: "ready" },
      prompt: "专管备份脚本",
      model: "faux/m",
      thinking: "high",
      memory: "",
      running: false,
    });
    assert.deepEqual(events, [
      { type: "changed", resource: "bots" },
      { type: "changed", resource: "chats" },
    ]);
    const [chat] = await t.db.select().from(channels).where(eq(channels.id, chatId));
    assert.deepEqual([chat!.botId, chat!.name], [id, null]);
    // 列表按新建的先后排：自动建的「团队助手」在前。
    assert.deepEqual(
      (await list()).map((b) => b.name),
      ["团队助手", "备份助手"],
    );
    assert.deepEqual((await list())[1], res.body);

    // 不写 model 就是用默认模型；职责说明可以为空。
    const plain = await create({ name: "db-01" });
    assert.equal(plain.status, 200);
    assert.ok(!("model" in plain.body));
    assert.equal(plain.body.prompt, "");
  });

  test("新建时校验请求体；机器不存在 404", async () => {
    const cases: [Record<string, unknown>, number, string][] = [
      [{ machineId: 42, name: "x" }, 400, "请指定已授权的工作环境 ID，或刷新页面后重试"],
      [{ name: "" }, 400, "请填写名称"],
      [{ name: "长".repeat(41) }, 400, "名称不能超过 40 个字符"],
      [{ name: "a@b" }, 400, "名称要写在一行里，不能有 @"],
      [{ name: "两行\n名字" }, 400, "名称要写在一行里，不能有 @"],
      [{ name: "x", prompt: null }, 400, "请填写职责说明"],
      [{ name: "x", prompt: "长".repeat(20_001) }, 400, "职责说明不能超过 20000 个字符"],
      [{ name: "x", model: "faux/没有这个" }, 400, "server 上没有模型 faux/没有这个"],
      [
        { name: "x", model: "offline/o1" },
        400,
        "Offline 还没有接入，不能选它的模型 offline/o1。先在设置里接入 Offline",
      ],
      [{ name: "x", model: "没有斜杠" }, 400, "模型要写成 provider/id 的形式"],
      [{ name: "x", model: null }, 400, "模型要写成 provider/id 的形式"],
      [{ name: "x", machineId: "no-such" }, 404, "这个工作环境不存在，请刷新后重试"],
    ];
    const before = (await list()).length;
    for (const [body, status, error] of cases) {
      const res = await create(body);
      assert.deepEqual([res.status, res.body], [status, { error }], JSON.stringify(body));
    }
    assert.equal((await list()).length, before);
    assert.equal((await t.db.select().from(channels)).length, before);
  });

  test("新建时可以选头像，列表里带着它；头像写错 400", async () => {
    const res = await create({ name: "头像助手", avatar: { shape: "cloud", color: 4 } });
    assert.equal(res.status, 200);
    assert.deepEqual(res.body.avatar, { shape: "cloud", color: 4 });
    const listed = (await list()).find((b) => b.id === res.body.id);
    assert.deepEqual(listed?.avatar, { shape: "cloud", color: 4 });
    for (const avatar of [
      { shape: "star", color: 1 },
      { shape: "round", color: 7 },
      { shape: "round", color: 1.5 },
      "round",
    ]) {
      const bad = await create({ name: "坏头像", avatar });
      assert.equal(bad.status, 400);
    }
    // 后面的测试按 Bot 的个数断言，删掉这个。
    await web.delete(`/api/bots/${res.body.id}`);
  });

  test("名称不区分大小写全团队唯一：重名 409，同时提交也只有一个成功", async () => {
    assert.equal((await create({ name: "Nginx" })).status, 200);
    const again = await create({ name: "nginx", machineId: "m2" });
    assert.deepEqual(
      [again.status, again.body],
      [409, { error: "已经有一个叫「nginx」的 Bot 了，换一个名称" }],
    );
    const same = await Promise.all(["Web-01", "web-01", "WEB-01"].map((name) => create({ name })));
    assert.deepEqual(same.map((r) => r.status).toSorted(), [200, 409, 409]);
    // 重名失败的没有留下没人要的对话。
    assert.equal((await t.db.select().from(channels)).length, (await list()).length);
  });

  test("编辑：只改写了的字段，model 写 null 改回默认；重名 409，不存在 404", async () => {
    const all = await list();
    const bot = all.find((b) => b.name === "备份助手")!;
    events.length = 0;
    const renamed = await web.patch<Bot>(`/api/bots/${bot.id}`, { name: "备份小助手" });
    assert.deepEqual(renamed.body, { ...bot, name: "备份小助手" });
    assert.deepEqual(events, [
      { type: "changed", resource: "bots" },
      { type: "changed", resource: "deliverables" },
    ]);
    events.length = 0;
    await web.patch(`/api/bots/${bot.id}`, { name: renamed.body.name });
    assert.deepEqual(events, [{ type: "changed", resource: "bots" }]);

    const cleared = await web.patch<Bot>(`/api/bots/${bot.id}`, { prompt: "", model: null });
    assert.equal(cleared.status, 200);
    assert.ok(!("model" in cleared.body));
    assert.deepEqual([cleared.body.name, cleared.body.prompt], ["备份小助手", ""]);
    const picked = await web.patch<Bot>(`/api/bots/${bot.id}`, { model: "faux/m2" });
    assert.equal(picked.body.model, "faux/m2");

    // 什么都没写：原样返回，不发事件。只改大小写不算和自己重名。
    events.length = 0;
    assert.deepEqual((await web.patch(`/api/bots/${bot.id}`, {})).body, picked.body);
    assert.deepEqual(events, []);
    const nginx = all.find((b) => b.name === "Nginx")!;
    assert.equal((await web.patch<Bot>(`/api/bots/${nginx.id}`, { name: "NGINX" })).status, 200);

    const cases: [Record<string, unknown>, number, string][] = [
      [{ name: "nginx" }, 409, "已经有一个叫「nginx」的 Bot 了，换一个名称"],
      [{ name: "" }, 400, "请填写名称"],
      [{ name: "@" }, 400, "名称要写在一行里，不能有 @"],
      [{ prompt: 42 }, 400, "请填写职责说明"],
      [{ model: "faux/没有这个" }, 400, "server 上没有模型 faux/没有这个"],
      [
        { model: "offline/o1" },
        400,
        "Offline 还没有接入，不能选它的模型 offline/o1。先在设置里接入 Offline",
      ],
    ];
    for (const [body, status, error] of cases) {
      const res = await web.patch(`/api/bots/${bot.id}`, body);
      assert.deepEqual([res.status, res.body], [status, { error }], JSON.stringify(body));
    }
    const missing = await web.patch("/api/bots/no-such", { name: "x" });
    assert.deepEqual([missing.status, missing.body], [404, { error: "没有这个 Bot" }]);
    assert.deepEqual(
      (await list()).find((b) => b.id === bot.id),
      picked.body,
    );
  });

  test("running 和记忆副本：任务执行中是 true，带回的记忆出现在列表里", async () => {
    const bot = (await list()).find((b) => b.name === "团队助手")!;
    const jobId = deps.hub.startJob({
      machineId: "m1",
      sessionId: bot.chatId,
      bot: { id: bot.id, name: bot.name, prompt: "" },
      model: { provider: "faux", id: "m", contextWindow: 1000 },
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "hi",
    })!;
    assert.deepEqual(
      (await list()).map((b) => b.running),
      [true, false, false, false, false],
    );
    const before = Date.now();
    runner.receive({ type: "done", jobId, seq: 1, status: "succeeded", memory: "老板喜欢简短" });
    await deps.persist.settled();
    const after = (await list())[0]!;
    assert.deepEqual([after.running, after.memory], [false, "老板喜欢简短"]);
    assert.ok(after.memoryUpdatedAt! >= before);
  });

  test("删除：先停掉执行中的任务；自己的对话和例行任务一起删，群聊里说过的话留着", async () => {
    const bot = (await list()).find((b) => b.name === "团队助手")!;
    const group = (await web.post<Chat>("/api/chats", { name: "巡检" })).body;
    await t.db
      .insert(messages)
      .values({ channelId: group.id, authorKind: "bot", authorId: bot.id, parts: [] });
    await t.db.insert(messages).values({
      channelId: bot.chatId,
      authorKind: "bot",
      authorId: bot.id,
      parts: [{ kind: "text", text: "在" }],
    });
    await t.db.insert(runs).values({ botId: bot.id, channelId: group.id, sessionId: group.id });
    await t.db.insert(routines).values({
      botId: bot.id,
      name: "巡检",
      instruction: "查磁盘",
      cron: "0 9 * * 1-5",
      channelId: group.id,
    });
    const jobId = deps.hub.startJob({
      machineId: "m1",
      sessionId: bot.chatId,
      bot: { id: bot.id, name: bot.name, prompt: "" },
      model: { provider: "faux", id: "m", contextWindow: 1000 },
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "hi",
    })!;

    events.length = 0;
    const res = await web.delete(`/api/bots/${bot.id}`);
    assert.deepEqual([res.status, res.body], [200, { ok: true }]);
    assert.deepEqual(runner.sent.at(-1), { type: "abort", jobId });
    // 停掉的任务立即结束，不再留在 hub 里。
    assert.equal(deps.hub.job(jobId), undefined);
    // 删除技能和连接、更新成果的对话位置各自另发 `changed`，这里只看前两条。
    assert.deepEqual(events.slice(0, 2), [
      { type: "changed", resource: "bots" },
      { type: "changed", resource: "chats" },
    ]);

    assert.ok((await list()).every((b) => b.id !== bot.id));
    assert.deepEqual(await t.db.select().from(bots).where(eq(bots.id, bot.id)), []);
    assert.deepEqual(await t.db.select().from(channels).where(eq(channels.botId, bot.id)), []);
    assert.deepEqual(await t.db.select().from(routines), []);
    assert.deepEqual(await t.db.select().from(runs), []);
    const left = await t.db.select().from(messages);
    assert.deepEqual(
      left.map((m) => [m.channelId, m.authorId]),
      [[group.id, bot.id]],
    );
    // 被停掉的任务之后才报上来的记忆，Bot 已经不在了，不出错也不写。
    runner.receive({ type: "done", jobId, seq: 1, status: "cancelled", memory: "x" });
    await deps.persist.settled();

    const again = await web.delete(`/api/bots/${bot.id}`);
    assert.deepEqual([again.status, again.body], [404, { error: "没有这个 Bot" }]);
    // 主机 Bot 删掉之后，名字可以给别的 Bot 用。
    assert.equal((await create({ name: "团队助手" })).status, 200);
  });
});
