import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Chat, Machine, ServerEvent } from "@minibot/protocol/api";
import { bots, channels, machines, settings } from "#core/db/schema/index.ts";
import { joinRunner } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps } from "#testing/app.ts";

const boss = { name: "老板", email: "boss@example.com", password: "correct horse" };

describe("主机 Bot：主机 runner 先连上，再建第一个账号", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("建账号之前不建；建账号之后有一个叫「团队助手」的 Bot 和它的对话", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    await joinRunner(deps.hub);
    await deps.persist.settled();
    assert.deepEqual(await t.db.select().from(bots), []);

    assert.equal((await web.post("/api/setup", boss)).status, 200);
    const list = (await web.get<Bot[]>("/api/bots")).body;
    assert.equal(list.length, 1);
    const [bot] = list;
    assert.deepEqual(
      [bot!.name, bot!.machineId, bot!.prompt, bot!.model, bot!.running],
      ["团队助手", "m1", "", undefined, false],
    );
    const machinesList = (await web.get<Machine[]>("/api/machines")).body;
    assert.deepEqual(
      machinesList.map((m) => [m.id, m.name, m.isHost, m.online]),
      [["m1", "主机", true, true]],
    );
    assert.deepEqual((await web.get<Chat[]>("/api/chats")).body, [
      { id: bot!.chatId, kind: "bot", botId: bot!.id, unread: false },
    ]);
    assert.equal((await t.db.select().from(settings))[0]!.hostBotCreated, true);
  });

  test("删掉之后不会再建：主机重新连上、再检查一次都不会", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    await web.post("/api/login", boss);
    const [bot] = (await web.get<Bot[]>("/api/bots")).body;
    assert.equal((await web.delete(`/api/bots/${bot!.id}`)).status, 200);

    await joinRunner(deps.hub);
    await deps.persist.settled();
    assert.equal(await deps.hostBot.ensure(), false);
    assert.deepEqual((await web.get("/api/bots")).body, []);
    assert.deepEqual(await t.db.select().from(channels), []);
  });
});

describe("主机 Bot：先建第一个账号，主机 runner 后连上", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("主机连上之前不建；连上之后建好，并通知网页", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    assert.equal((await web.post("/api/setup", boss)).status, 200);
    assert.deepEqual((await web.get("/api/bots")).body, []);
    assert.equal((await t.db.select().from(settings))[0]!.hostBotCreated, false);
    const waiting = await web.post<Bot>("/api/bots", {
      name: "日报助手",
      prompt: "整理日报",
      avatar: { shape: "cloud", color: 4 },
      model: "faux/m",
    });
    assert.equal(waiting.status, 200);
    assert.deepEqual(waiting.body.workspace, { id: waiting.body.id, status: "unavailable" });
    assert.equal(waiting.body.machineId, undefined);

    // 不是主机的机器连上不算。
    await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    assert.deepEqual((await web.get("/api/bots")).body, [waiting.body]);

    const published: ServerEvent[] = [];
    const original = deps.events.publish;
    deps.events.publish = (event) => {
      published.push(event);
      original(event);
    };
    const [, racing] = await Promise.all([
      joinRunner(deps.hub),
      web.post<Bot>("/api/bots", { name: "会议助手", prompt: "" }),
    ]);
    await deps.persist.settled();
    const list = (await web.get<Bot[]>("/api/bots")).body;
    assert.equal(racing.status, 200);
    assert.deepEqual(list.map((b) => [b.name, b.machineId, b.workspace?.status]).toSorted(), [
      ["会议助手", "m1", "ready"],
      ["团队助手", "m1", "ready"],
      ["日报助手", "m1", "ready"],
    ]);
    assert.deepEqual(
      list.find((bot) => bot.id === waiting.body.id),
      {
        ...waiting.body,
        machineId: "m1",
        workspace: { id: waiting.body.id, status: "ready" },
      },
    );
    assert.ok(published.some((event) => event.type === "changed" && event.resource === "bots"));

    // 之后主机每次重连都不会再建。
    await joinRunner(deps.hub);
    await deps.persist.settled();
    assert.equal((await web.get<Bot[]>("/api/bots")).body.length, 3);
  });
});

describe("主机 Bot：同时触发", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("建账号和主机连上同时发生、又同时检查很多次，也只建一个", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    await joinRunner(deps.hub);
    const [setup] = await Promise.all([web.post("/api/setup", boss), deps.persist.settled()]);
    assert.equal(setup.status, 200);
    const results = await Promise.all(Array.from({ length: 8 }, () => deps.hostBot.ensure()));
    // 建账号和主机连上这两处里有一处已经建好了，后面这 8 次都不该再建。
    assert.deepEqual(new Set(results), new Set([false]));
    assert.equal((await t.db.select().from(bots)).length, 1);
    assert.equal((await t.db.select().from(channels)).length, 1);
  });
});

describe("主机 Bot：条件满足后同时检查", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();

  test("8 次同时检查只有 1 次建了；「团队助手」这个名字被占时加序号", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    await web.post("/api/setup", boss);
    await joinRunner(deps.hub, { machineId: "m2", name: "file-server", host: false });
    await deps.persist.settled();
    const taken = await web.post("/api/bots", { machineId: "m2", name: "团队助手", prompt: "" });
    assert.equal(taken.status, 200);

    // 直接写表来放一台主机，不经过 hub：这样下面 8 次检查之前没有别的地方触发过。
    await t.db.insert(machines).values({
      id: "m1",
      name: "主机",
      os: "linux",
      arch: "x64",
      runnerVersion: "0",
      credentialHash: "x",
      isHost: true,
      workspace: true,
    });
    const results = await Promise.all(Array.from({ length: 8 }, () => deps.hostBot.ensure()));
    assert.deepEqual(results.filter(Boolean), [true]);
    const list = (await web.get<Bot[]>("/api/bots")).body;
    assert.deepEqual(
      list.map((b) => [b.name, b.machineId]),
      [
        ["团队助手", "m2"],
        ["团队助手 2", "m1"],
      ],
    );
  });
});
