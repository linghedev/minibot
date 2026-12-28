import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bug, Member, Chat, Message } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队缺陷", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("校验来源和负责人，修复后可以重新打开，并拒绝旧版本覆盖", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const url = "/api/bugs";
    assert.equal((await web.get(url)).status, 401);
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "correct horse",
    });
    const [member] = (await web.get<Member[]>("/api/members")).body;
    const input = {
      title: " 导出为空 ",
      steps: "点击导出",
      severity: "高",
      messageId: null,
      ownerId: member!.id,
    };
    for (const bad of [
      { title: " " },
      { severity: "未知" },
      { messageId: "missing" },
      { ownerId: "missing" },
    ])
      assert.equal((await web.post(url, { ...input, ...bad })).status, 400);
    const chat = (await web.post<Chat>("/api/chats", { name: "排查" })).body;
    const message = (
      await web.post<Message>(`/api/chats/${chat.id}/messages`, { text: "导出为空" })
    ).body;
    assert.ok(message.id);
    assert.equal((await web.post(url, { ...input, messageId: message.id })).status, 200);
    const read = async () => (await web.get<Bug[]>(url)).body[0]!;
    const first = await read();
    assert.equal(first.title, "导出为空");
    assert.equal(first.status, "待处理");
    assert.deepEqual(first.source, { chatId: chat.id, messageId: message.id, botId: null });
    await web.delete("/api/chats/" + chat.id);
    assert.equal((await read()).source, null);
    const path = url + "/" + first.id;
    let revision = 1;
    for (const status of ["修复中", "已修复", "已关闭", "待处理"]) {
      assert.equal((await web.patch(path, { ...input, status, revision: revision++ })).status, 200);
      assert.equal((await read()).status, status);
    }
    assert.equal((await web.patch(path, first)).status, 409);
  });
});
