/** 两个成员共同整理链接，删除来源对话后仍能使用书签。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bookmark, Chat, Invite, Message, ServerEvent } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队书签", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员共享、编辑、清除来源和删除", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const path = "/api/bookmarks";
    assert.equal((await b.get(path)).status, 401);
    await a.post("/api/setup", {
      name: "小青",
      email: "a@example.org",
      password: "sample password",
    });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const login = await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小白",
      email: "b@example.org",
      password: "sample password",
    });
    const socket = new FakeSocket();
    deps.events.attach(
      socket.asWebSocket(),
      (await deps.authenticate(login.setCookie[0]!.split(";")[0]!))!,
    );
    const chat = (await a.post<Chat>("/api/chats", { name: "开发" })).body;
    const fields = {
      title: "仓库",
      url: "https://example.org/repo",
      description: "开发入口",
      category: "开发",
    };
    const msg = (await a.post<Message>(`/api/chats/${chat.id}/messages`, { text: fields.url }))
      .body;
    assert.deepEqual((await a.post(path, { ...fields, url: "javascript:void(0)" })).body, {
      error: "请填写以 http:// 或 https:// 开头的有效网址",
    });
    const { id } = (await a.post<{ id: string }>(path, { ...fields, messageId: msg.id })).body;
    const list = async () => (await b.get<Bookmark[]>(path)).body;
    assert.deepEqual(await list(), [
      { ...fields, id, source: { messageId: msg.id, chatId: chat.id, botId: null } },
    ]);
    await b.put(path + "/" + id, { ...fields, title: "  项目  ", messageId: "other" });
    assert.equal((await list())[0]?.source?.messageId, msg.id);
    await a.delete("/api/chats/" + chat.id);
    assert.deepEqual(await list(), [{ ...fields, id, title: "项目", source: null }]);
    assert.equal((await b.post(path, { ...fields, messageId: msg.id })).status, 404);
    await b.delete(path + "/" + id);
    assert.deepEqual(await list(), []);
    assert.equal((await a.put(path + "/" + id, fields)).status, 404);
    assert.equal(
      (socket.sent as ServerEvent[]).filter(
        (e) => e.type === "changed" && e.resource === "bookmarks",
      ).length,
      3,
    );
  });
});
