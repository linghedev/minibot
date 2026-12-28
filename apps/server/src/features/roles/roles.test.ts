import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TeamRole, RoleHandoff, Bot } from "@minibot/protocol/api";
import { settings } from "#core/db/schema/index.ts";
import { joinRunner } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps } from "#testing/app.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("分工与交接", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("保存署名、允许跨分工交接，询问时下发最新目录", async () => {
    const deps = await testDeps(t.db);
    const host = await joinRunner(deps.hub);
    await deps.persist.settled();
    const web = testClient(deps.http);
    assert.equal((await web.get("/api/roles")).status, 401);
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "correct horse",
    });
    const list = async () => (await web.get<TeamRole[]>("/api/roles")).body;
    const entries = await list();
    const member = entries.find((e) => e.kind === "member")!;
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    const body = {
      owns: "版本发布",
      skills: "编写公告",
      avoid: "竞品整理",
      editor: "其他人",
      updatedAt: 1,
    };
    assert.equal((await web.put("/api/roles/member/" + member.id, body)).status, 200);
    assert.equal(
      (await web.put("/api/roles/bot/" + bot.id, { owns: "竞品整理", skills: "", avoid: "发布" }))
        .status,
      200,
    );
    const role = (await list()).find((e) => e.id === member.id)!.role!;
    assert.equal(role.editor, "小林");
    assert.ok(role.updatedAt > 1);
    assert.equal(
      (await web.post("/api/role-handoffs", { memberId: member.id, task: "竞品整理" })).status,
      200,
    );
    const tasks = async () => (await web.get<RoleHandoff[]>("/api/role-handoffs")).body;
    const task = (await tasks())[0]!;
    assert.equal(task.sender, "小林");
    await web.delete("/api/role-handoffs/" + task.id);
    assert.deepEqual(await tasks(), []);
    await t.db.update(settings).set({ defaultModel: "faux/m" });
    await web.post("/api/chats/" + bot.chatId + "/messages", { text: "版本发布这件事该找谁？" });
    const job = host.sent.find((m) => m.type === "job");
    assert.ok(job);
    assert.match(job.prompt, /引用具体分工/);
    assert.match(job.prompt, /"名字":"小林","负责":"版本发布"/);
    assert.match(job.prompt, /"名字":"团队助手","负责":"竞品整理"/);
  });
});
