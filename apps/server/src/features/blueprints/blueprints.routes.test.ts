/** 通过登录接口验证模板的预览、群成员重映射、技能与例行任务的往返。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Blueprint, BlueprintResult, Bot, Chat } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("模板中心", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("预览无写入，重复实例化后负责人、任务和技能均属于新团队", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const path = "/api/blueprints";
    assert.equal((await web.get(path)).status, 401);
    await web.post("/api/setup", {
      name: "成员",
      email: "bp@example.com",
      password: "correct horse",
    });
    const catalog = (await web.get<Blueprint[]>(path)).body;
    assert.equal(catalog.length, 5);
    const list = async () => (await web.get<Bot[]>("/api/bots")).body;
    const before = await list();
    for (const item of catalog) {
      const preview = await web.post(path + "/preview", item);
      assert.equal(preview.status, 200, JSON.stringify(preview.body));
    }
    const blueprint = catalog[0]!;
    const create = (b: Blueprint) =>
      web.post<BlueprintResult>(path + "/instantiate", { blueprint: b, context: "研究日本市场" });
    assert.equal((await create({ ...blueprint, lead: "未知" })).status, 400);
    const invalid = structuredClone(blueprint);
    invalid.bots[2]!.skills[0]!.name = "mismatch";
    assert.equal((await create(invalid)).status, 400);
    assert.deepEqual(await list(), before);
    const first = await create(blueprint);
    assert.equal(first.status, 200, JSON.stringify(first.body));
    const exported = (await web.get<Blueprint>(path + "/chats/" + first.body.groupId)).body;
    assert.equal(exported.lead, blueprint.lead);
    assert.deepEqual(
      exported.bots.map((r) => r.name),
      blueprint.bots.map((r) => r.name),
    );
    assert.equal(deps.routines.scheduled().size, 1);
    const lead = exported.bots.find((b) => b.name === exported.lead)!;
    assert.match(lead.prompt, /研究日本市场/);
    assert.deepEqual(lead.skills, blueprint.bots[0]!.skills);
    assert.deepEqual(lead.routines, blueprint.bots[0]!.routines);
    const second = await create(exported);
    const chat = (await web.get<Chat[]>("/api/chats")).body.find(
      (c) => c.id === second.body.groupId,
    );
    assert.ok(chat?.kind === "group");
    assert.deepEqual(chat.memberBotIds, second.body.botIds);
    assert.ok(chat.leadBotId && second.body.botIds.includes(chat.leadBotId));
    assert.ok(!first.body.botIds.includes(chat.leadBotId));
    const single = (await web.get<Blueprint>(path + "/bots/" + chat.leadBotId)).body;
    assert.equal(single.bots[0]!.routines[0]!.target, "bot");
    const clone = await create(single);
    assert.equal(clone.body.botIds.length, 1);
    assert.equal(clone.body.groupId, undefined);
    assert.equal((await list()).length, before.length + 7);
    deps.routines.stop();
  });
});
