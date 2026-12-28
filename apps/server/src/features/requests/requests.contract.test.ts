import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { PoolRequest, Chat, Message } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("需求池", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("从群聊收录，评估后保留后续动作和不做原因，旧版本不能覆盖决定", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const url = "/api/requests";
    assert.equal((await web.get(url)).status, 401);
    await web.post("/api/setup", {
      name: "小王",
      email: "wang@example.com",
      password: "correct horse",
    });
    const chat = (await web.post<Chat>("/api/chats", { name: "反馈" })).body;
    const message = (
      await web.post<Message>(`/api/chats/${chat.id}/messages`, { text: "支持导出" })
    ).body;
    const input = {
      title: "导出",
      description: "支持导出",
      priority: "中",
      source: "群聊",
      proposer: "小王",
    };
    assert.deepEqual((await web.post(url, { ...input, title: " " })).body, {
      error: "请填写需求标题",
    });
    assert.equal((await web.post(url, { ...input, messageId: "missing" })).status, 404);
    const item = (await web.post<PoolRequest>(url, { ...input, messageId: message.id })).body;
    assert.deepEqual(item.origin, { messageId: message.id, chatId: chat.id, botId: null });
    assert.equal(item.status, "待评估");
    const path = url + "/" + item.id;
    const accepted = (
      await web.patch<PoolRequest>(path, {
        ...item,
        status: "已采纳",
        priority: "高",
        followUp: "联系客户",
      })
    ).body;
    assert.equal(accepted.priority, "高");
    assert.equal((await web.patch(path, item)).status, 409);
    const declined = (
      await web.patch<PoolRequest>(path, {
        ...accepted,
        status: "不做",
        reason: "已有替代方案",
        followUp: "",
      })
    ).body;
    await web.patch(path, { ...declined, status: "待评估", reason: "" });
    const [result] = (await web.get<PoolRequest[]>(url)).body;
    assert.equal(result?.reason, "已有替代方案");
    assert.equal(result?.followUp, "联系客户");
  });
});
