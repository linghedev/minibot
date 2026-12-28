/** 经登录接口和网页事件验证团队计划的读写。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Sprint, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("迭代计划", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("日期、负责人和状态有效才写入并广播", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    assert.equal((await web.get("/api/sprints")).status, 401);
    const setup = await web.post<SignedIn>("/api/setup", {
      name: "林",
      email: "lin@example.com",
      password: "correct horse",
    });
    const page = new FakeSocket();
    deps.events.attach(
      page.asWebSocket(),
      (await deps.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
    const input = { name: "发布", start: "2026-12-28", end: "2026-12-28", goal: "交付首版" };
    assert.deepEqual((await web.post("/api/sprints", { ...input, end: "2026-12-27" })).body, {
      error: "结束日期不能早于开始日期",
    });
    const { id } = (await web.post<{ id: string }>("/api/sprints", input)).body;
    const list = async () => (await web.get<Sprint[]>("/api/sprints")).body;
    assert.deepEqual(await list(), [{ ...input, id, items: [] }]);
    const item = { sprintId: id, title: "试用", ownerId: setup.body.member.id, hours: 1.5 };
    assert.equal((await web.post("/api/sprint-items", { ...item, hours: 0 })).status, 400);
    assert.equal(
      (await web.post("/api/sprint-items", { ...item, ownerId: crypto.randomUUID() })).status,
      404,
    );
    assert.equal((await web.post("/api/sprint-items", item)).status, 200);
    const first = (await list())[0]!.items[0]!;
    assert.equal(first.status, "todo");
    assert.equal(
      (await web.patch("/api/sprint-items", { id: first.id, status: "bad" })).status,
      400,
    );
    for (const status of ["doing", "done"]) {
      await web.patch("/api/sprint-items", { id: first.id, status });
      assert.deepEqual((await list())[0]!.items, [{ ...item, id: first.id, status }]);
    }
    assert.deepEqual(
      page.sent,
      Array.from({ length: 4 }, () => ({ type: "changed", resource: "sprints" })),
    );
  });
});
