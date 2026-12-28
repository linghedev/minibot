import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, Invite, TeamSkill } from "@minibot/protocol/api";
import { settings } from "#core/db/schema/index.ts";
import { testClient } from "#testing/client.ts";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";

describe("团队技能库", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("共享示例、复制、修改、参数核对和任务结果", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const path = "/api/team-skills";
    const list = async () => (await web.get<TeamSkill[]>(path)).body;
    assert.equal((await web.get(path)).status, 401);
    const host = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.org",
      password: "test password",
    });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const examples = await list();
    assert.equal(examples.length, 3);
    const copy = {
      ...examples[0]!,
      name: "整理讨论",
      botId: bot.id,
      fields: [{ label: "主题", value: "" }],
    };
    const { id } = (await web.post<{ id: string }>(path, copy)).body;
    const url = path + "/" + id;
    assert.equal((await web.put(url, { ...copy, name: "迭代讨论" })).status, 200);
    assert.equal((await list())[0]?.name, "迭代讨论");
    const guest = testClient(deps.http);
    const invite = (await web.post<Invite>("/api/invites")).body;
    await guest.post("/api/invites/" + invite.token + "/accept", {
      name: "小吴",
      email: "wu@example.org",
      password: "guest password",
    });
    assert.equal((await guest.get<TeamSkill[]>(path)).body[0]?.name, "迭代讨论");
    const input = { botId: bot.id, fields: [{ label: "主题", value: "移动端布局" }] };
    assert.equal((await web.post(url + "/run", { ...input, fields: [] })).status, 409);
    assert.equal((await web.post(url + "/run", copy)).status, 400);
    assert.equal((await web.post(url + "/run", input)).status, 200);
    assert.equal((await list())[0]?.history[0]?.status, "failed");
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    assert.equal((await guest.post(url + "/run", input)).status, 200);
    const job = host.sent.find((m) => m.type === "job")!;
    assert.match(JSON.stringify(job), /移动端布局/);
    assert.notEqual(job.sessionId, bot.chatId);
    assert.equal((await list())[0]?.history[0]?.status, "running");
    host.receive({
      type: "event",
      jobId: job.jobId,
      seq: 1,
      event: { kind: "text", text: "周五交付" },
    });
    host.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
    await deps.runs.settled();
    const records = (await list())[0]!.history;
    assert.equal(records.length, 2);
    assert.equal(records[0]?.result, "周五交付");
    assert.equal(records[0]?.status, "succeeded");
    assert.equal(records[0]?.member, "小吴");
    assert.equal(records[1]?.member, "小林");
    assert.deepEqual(records[0]?.fields, input.fields);
  });
});
