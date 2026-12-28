/** 通过登录会话和实时事件验证目标的写入、冲突和删除。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Goal, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";
describe("团队目标", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("写入后才广播，过期版本不能覆盖当前进度", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const setup = await web.post<SignedIn>("/api/setup", {
      name: "小雨",
      email: "yu@example.com",
      password: "correct horse",
    });
    const guest = testClient(deps.http);
    const { token } = (await web.post<{ token: string }>("/api/invites")).body;
    const owner = (
      await guest.post<SignedIn>(`/api/invites/${token}/accept`, {
        name: "林",
        email: "lin@example.com",
        password: "correct horse",
      })
    ).body.member;
    const who = await deps.authenticate(setup.setCookie[0]!.split(";")[0]!);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), who!);
    const body = {
      name: "完善文档",
      description: "",
      ownerId: owner.id,
      deadline: "2026-12-28",
      results: [{ name: "示例", current: 1, target: 3 }],
    };
    const path = "/api/goals";
    assert.equal((await web.post(path, { ...body, results: [] })).status, 400);
    assert.equal((await web.post(path, { ...body, ownerId: "missing" })).status, 400);
    const goal = (await web.post<Goal>(path, body)).body;
    const url = path + "/" + goal.id;
    const edit = {
      ...body,
      version: goal.version,
      results: [{ name: "示例", current: 3, target: 3 }],
    };
    assert.deepEqual((await guest.get<Goal[]>(path)).body, [goal]);
    assert.equal((await guest.patch(url, edit)).status, 200);
    assert.equal((await web.patch(url, edit)).status, 409);
    assert.deepEqual((await web.get<Goal[]>(path)).body[0]?.results, edit.results);
    assert.equal((await web.delete(url)).status, 200);
    assert.deepEqual((await web.get(path)).body, []);
    assert.deepEqual(
      page.sent.filter((e) => e.resource === "goals"),
      Array.from({ length: 3 }, () => ({ type: "changed", resource: "goals" })),
    );
  });
});
