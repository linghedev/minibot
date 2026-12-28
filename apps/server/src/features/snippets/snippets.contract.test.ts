/** 用两个独立会话验证团队片段、来源和变更通知。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, Message, Snippet, Invite } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队代码片段", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员共享原文，编辑保留来源，删除群聊只清除来源", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const path = "/api/snippets";
    assert.equal((await a.get(path)).status, 401);
    await a.post("/api/setup", {
      name: "小李",
      email: "li@example.com",
      password: "correct horse",
    });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const login = await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "wang@example.com",
      password: "correct horse",
    });
    const socket = new FakeSocket();
    deps.events.attach(
      socket.asWebSocket(),
      (await deps.authenticate(login.setCookie[0]!.split(";")[0]!))!,
    );
    const group = (await a.post<Chat>("/api/chats", { name: "发布" })).body;
    const content = "  echo 'abc'  \n";
    const msg = (
      await a.post<Message>(`/api/chats/${group.id}/messages`, {
        text: "```sh\n" + content + "\n```",
      })
    ).body;
    const body = { title: "输出", language: "sh", content, description: "示例" };
    const list = async () => (await b.get<Snippet[]>(path)).body;
    assert.deepEqual((await a.post(path, { ...body, content: "  " })).body, {
      error: "请填写代码内容",
    });
    assert.deepEqual((await a.post(path, { ...body, messageId: "missing" })).body, {
      error: "原消息已不存在",
    });
    assert.equal((await a.post(path, { ...body, messageId: msg.id })).status, 200);
    const id = (await list())[0]!.id;
    const source = { messageId: msg.id, chatId: group.id, botId: null };
    assert.deepEqual(await list(), [{ id, ...body, source }]);
    const edited = { ...body, title: "打印" };
    await b.put(path + "/" + id, edited);
    assert.deepEqual(await list(), [{ id, ...edited, source }]);
    await a.delete("/api/chats/" + group.id);
    assert.deepEqual(await list(), [{ id, ...edited, source: null }]);
    await a.delete(path + "/" + id);
    assert.deepEqual(await list(), []);
    assert.equal((await b.put(path + "/" + id, body)).status, 404);
    assert.equal(
      socket.sent.filter((e) => e.type === "changed" && e.resource === "snippets").length,
      3,
    );
  });
});
