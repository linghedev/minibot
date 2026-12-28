import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Chat, InboxItem, Invite, Message } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("待我处理", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("分别投递、拒绝代处理，同一条消息的状态按成员隔离", async () => {
    const deps = await testDeps(t.db);
    const api = deps.http;
    const a = testClient(api),
      b = testClient(api);
    const password = "correct horse";
    await a.post("/api/setup", { name: "小林", email: "lin@example.org", password });
    const { token } = (await a.post<Invite>("/api/invites")).body;
    await b.post(`/api/invites/${token}/accept`, {
      name: "小周",
      email: "zhou@example.org",
      password,
    });
    const { id } = (await a.post<Chat>("/api/chats", { name: "发布讨论" })).body;
    const path = `/api/chats/${id}/messages`;
    const first = (await a.post<Message>(path, { text: "@小周 校对公告 @小周" })).body;
    const second = (await b.post<Message>(path, { text: "@小林 请检查安装步骤" })).body;
    const list = async (c: typeof a) => (await c.get<InboxItem[]>("/api/inbox")).body;
    assert.deepEqual(
      (await list(a)).map((i) => i.id),
      [second.id],
    );
    assert.deepEqual(
      (await list(b)).map((i) => i.id),
      [first.id],
    );
    const mark = (c: typeof a, key: string, status: string) =>
      c.post("/api/inbox/" + key, { kind: "mention", status });
    assert.equal((await mark(a, first.id, "done")).status, 404);
    assert.equal((await mark(b, first.id, "later")).status, 200);
    assert.equal((await list(b))[0]?.status, "later");
    const reply = await b.post<Message>(path, { text: "已校对", replyTo: first.id });
    assert.equal(reply.body.reference?.id, first.id);
    await mark(b, first.id, "done");
    assert.equal((await list(b))[0]?.status, "done");
    assert.equal((await list(a))[0]?.status, "pending");
    const shared = await deps.messages.store({
      chatId: id,
      author: { kind: "routine", id: "daily", name: "每日检查", botId: "report", via: "schedule" },
      text: "@小林 @小周 请核对统计",
      attachments: [],
    });
    assert.equal((await mark(a, shared.row.id, "done")).status, 200);
    assert.equal((await list(a)).find((i) => i.id === shared.row.id)?.status, "done");
    assert.equal((await list(b)).find((i) => i.id === shared.row.id)?.status, "pending");
  });
});
