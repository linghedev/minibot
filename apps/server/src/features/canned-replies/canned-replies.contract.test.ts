/** 从两个独立会话验证常用回复的可见性与通知。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { CannedReply, Invite } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队常用回复", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("两位成员共享增删改，只有写入成功才通知", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const url = "/api/canned-replies";
    assert.equal((await b.get(url)).status, 401);
    const password = "correct horse";
    await a.post("/api/setup", { name: "小刘", email: "a@example.com", password });
    const invite = (await a.post<Invite>("/api/invites")).body;
    const joined = await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "b@example.com",
      password,
    });
    const page = new FakeSocket();
    deps.events.attach(
      page.asWebSocket(),
      (await deps.authenticate(joined.setCookie[0]!.split(";")[0]!))!,
    );
    const input = { title: "提 issue", category: "协作", body: "版本号\n复现步骤" };
    assert.deepEqual((await a.post(url, { ...input, body: " " })).body, { error: "请填写正文" });
    const { id } = (await a.post<CannedReply>(url, input)).body;
    assert.deepEqual((await b.get(url)).body, [{ id, ...input }]);
    const edited = { ...input, category: "排查" };
    await b.put(url + "/" + id, edited);
    assert.deepEqual((await a.get(url)).body, [{ id, ...edited }]);
    await a.delete(url + "/" + id);
    assert.deepEqual((await b.get(url)).body, []);
    assert.equal((await b.put(url + "/" + id, input)).status, 404);
    assert.deepEqual(
      page.sent.filter((e) => e.resource === "canned-replies"),
      Array.from({ length: 3 }, () => ({ type: "changed", resource: "canned-replies" })),
    );
  });
});
