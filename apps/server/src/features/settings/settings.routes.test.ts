import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Settings, TeamMemory } from "@minibot/protocol/api";
import { eq } from "drizzle-orm";
import { bots, channels, messages, settings, users } from "#core/db/schema/index.ts";
import { createJoinKeyService } from "./join-key.service.ts";
import { joinRunner, FakeSocket, TEST_JOIN_KEY } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

// 这一组测试按顺序进行，共用一套依赖。
describe("对话、团队记忆、设置的接口", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  const events: unknown[] = [];

  test("没登录都是 401", async () => {
    deps = await testDeps(t.db);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), { sessionId: "s", member: { ...boss, id: "u" } });
    page.send = (text) => void events.push(JSON.parse(text));
    web = testClient(deps.http);
    for (const res of [
      await web.get("/api/chats"),
      await web.post("/api/chats", { name: "巡检" }),
      await web.get("/api/memory"),
      await web.put("/api/memory", { text: "x" }),
      await web.get("/api/settings"),
      await web.patch("/api/settings", { timezone: "UTC" }),
    ])
      assert.deepEqual([res.status, res.body], [401, { error: "请先登录" }]);
    await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", boss);
  });

  test("对话列表：每个 Bot 自己的对话加全部群聊，带最后一条消息的时间", async () => {
    const [own] = (await web.get<Chat[]>("/api/chats")).body;
    assert.ok(own?.kind === "bot");
    assert.deepEqual(Object.keys(own).toSorted(), ["botId", "id", "kind", "unread"]);

    events.length = 0;
    const created = await web.post<Chat>("/api/chats", { name: " 巡检 " });
    assert.equal(created.status, 200);
    assert.deepEqual(created.body, {
      id: created.body.id,
      kind: "group",
      name: "巡检",
      unread: false,
    });
    assert.deepEqual(events, [{ type: "changed", resource: "chats" }]);
    const [row] = await t.db.select().from(channels).where(eq(channels.id, created.body.id));
    const [member] = await t.db.select().from(users);
    assert.equal(row!.createdBy, member!.id);
    // 群聊可以重名。
    const twin = await web.post<Chat>("/api/chats", { name: "巡检" });
    assert.equal(twin.status, 200);

    const say = (channelId: string, at: number) =>
      t.db.insert(messages).values({
        channelId,
        authorKind: "member",
        authorId: member!.id,
        parts: [{ kind: "text", text: "在吗" }],
        createdAt: new Date(at),
      });
    await say(created.body.id, 1000);
    await say(created.body.id, 3000);
    await say(created.body.id, 2000);
    await say(own.id, 5000);
    assert.deepEqual((await web.get<Chat[]>("/api/chats")).body, [
      { ...own, lastMessageAt: 5000, preview: "在吗" },
      { ...created.body, lastMessageAt: 3000, preview: "在吗" },
      twin.body,
    ]);
  });

  test("建群聊时校验名称", async () => {
    const cases: [unknown, string][] = [
      [[], "请求体必须是一个 JSON 对象"],
      [{}, "请填写名称"],
      [{ name: " " }, "请填写名称"],
      [{ name: "长".repeat(41) }, "名称不能超过 40 个字符"],
    ];
    for (const [body, error] of cases) {
      const res = await web.post("/api/chats", body);
      assert.deepEqual([res.status, res.body], [400, { error }]);
    }
  });

  test("团队记忆只读：带大小和最后是哪个 Bot 什么时候改的；没有保存的接口", async () => {
    assert.deepEqual((await web.get("/api/memory")).body, { text: "", size: 0 });
    const text = "\n# 约定\n\n- 巡检每天 9 点\n";
    const [bot] = await t.db.select().from(bots);
    const at = new Date(5000);
    await t.db
      .update(settings)
      .set({ teamMemory: text, teamMemoryUpdatedAt: at, teamMemoryUpdatedBy: bot!.id });
    assert.deepEqual((await web.get<TeamMemory>("/api/memory")).body, {
      text,
      size: Buffer.byteLength(text),
      updatedAt: 5000,
      updatedBy: bot!.id,
    });
    const res = await web.put("/api/memory", { text: "" });
    assert.equal(res.status, 404);
    assert.equal((await t.db.select().from(settings))[0]!.teamMemory, text);
  });

  test("读设置：加入密钥、按请求推断的 server 地址；还没选默认模型时没有这个字段", async () => {
    const res = await web.get<Settings>("/api/settings");
    assert.equal(res.status, 200);
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
    assert.deepEqual(res.body, {
      timezone: zone,
      joinKey: TEST_JOIN_KEY,
      serverUrl: "http://localhost",
    });

    // 设了 MINIBOT_URL、环境变量盖过了加入密钥时，返回的是实际生效的值。
    const configured = testClient(
      (
        await testDeps(t.db, {
          serverUrl: "https://bot.example.com",
          joinKey: createJoinKeyService({ db: t.db, stored: TEST_JOIN_KEY, env: "from-env" }),
        })
      ).http,
    );
    await configured.post("/api/login", boss);
    const fixed = (await configured.get<Settings>("/api/settings")).body;
    assert.deepEqual([fixed.serverUrl, fixed.joinKey], ["https://bot.example.com", "from-env"]);
  });

  test("改默认模型和默认时区：只改写了的字段，成功后发 changed", async () => {
    events.length = 0;
    const model = await web.patch<Settings>("/api/settings", { defaultModel: "faux/m" });
    assert.equal(model.status, 200);
    assert.equal(model.body.defaultModel, "faux/m");
    const zone = await web.patch<Settings>("/api/settings", { timezone: "america/new_york" });
    assert.deepEqual([zone.body.defaultModel, zone.body.timezone], ["faux/m", "America/New_York"]);
    assert.deepEqual(events, [
      { type: "changed", resource: "settings" },
      { type: "changed", resource: "settings" },
    ]);
    const both = await web.patch<Settings>("/api/settings", {
      defaultModel: "faux/m2",
      timezone: "Asia/Shanghai",
      joinKey: "不能改",
      serverUrl: "不能改",
    });
    assert.deepEqual(both.body, {
      defaultModel: "faux/m2",
      timezone: "Asia/Shanghai",
      joinKey: TEST_JOIN_KEY,
      serverUrl: "http://localhost",
    });
    assert.deepEqual((await web.get("/api/settings")).body, both.body);

    events.length = 0;
    assert.deepEqual((await web.patch("/api/settings", {})).body, both.body);
    assert.deepEqual(events, []);
  });

  test("模型不是 server 上有的、时区不是合法的 IANA 时区名时 400，什么都不改", async () => {
    const before = (await web.get("/api/settings")).body;
    const cases: [Record<string, unknown>, string][] = [
      [{ defaultModel: "faux/没有这个" }, "server 上没有模型 faux/没有这个"],
      [{ defaultModel: "deepseek" }, "模型要写成 provider/id 的形式"],
      [{ defaultModel: null }, "模型要写成 provider/id 的形式"],
      [{ timezone: "+08:00" }, "时区要写 IANA 时区名，例如 Asia/Shanghai"],
      [{ timezone: "Mars/Phobos" }, "时区要写 IANA 时区名，例如 Asia/Shanghai"],
      [{ timezone: 8 }, "时区要写 IANA 时区名，例如 Asia/Shanghai"],
      // 有一项不对时，另一项对的也不改。
      [
        { defaultModel: "faux/m", timezone: "不是时区" },
        "时区要写 IANA 时区名，例如 Asia/Shanghai",
      ],
    ];
    events.length = 0;
    for (const [body, error] of cases) {
      const res = await web.patch("/api/settings", body);
      assert.deepEqual([res.status, res.body], [400, { error }], JSON.stringify(body));
    }
    assert.deepEqual((await web.get("/api/settings")).body, before);
    assert.deepEqual(events, []);
  });
});
