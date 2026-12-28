/** 经两位成员的会话验证团队清单、写入通知和成员离开后的归属。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { TeamTodo, Invite, SignedIn, ServerEvent } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队待办", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("跨成员拆分、分配、完成、重开和删除，失败不广播", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const url = "/api/todos";
    assert.equal((await a.get(url)).status, 401);
    const password = "example123";
    const setup = await a.post<SignedIn>("/api/setup", {
      name: "林",
      email: "lin@example.org",
      password,
    });
    const invite = await a.post<Invite>("/api/invites");
    const {
      body: { member },
    } = await b.post<SignedIn>(`/api/invites/${invite.body.token}/accept`, {
      name: "陈",
      email: "chen@example.org",
      password,
    });
    const page = new FakeSocket();
    deps.events.attach(
      page.asWebSocket(),
      (await deps.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
    const notices = () =>
      (page.sent as ServerEvent[]).filter((e) => e.type === "changed" && e.resource === "todos")
        .length;
    const {
      body: { id },
    } = await a.post<{ id: string }>(url, { title: " 发布 " });
    const list = async () => (await a.get<TeamTodo[]>(url)).body;
    assert.deepEqual(await list(), [{ id, title: "发布", subtasks: [] }]);
    const path = `${url}/${id}/subtasks`;
    const body = { title: "写说明", assigneeId: member.id };
    assert.deepEqual((await a.post(path, { ...body, title: " " })).body, {
      error: "请填写子任务标题",
    });
    assert.deepEqual((await a.post(path, { ...body, assigneeId: "missing" })).body, {
      error: "没有这个成员",
    });
    assert.deepEqual((await a.post(url + "/missing/subtasks", body)).body, {
      error: "没有这条待办",
    });
    assert.equal(notices(), 1);
    const task = (await a.post<{ id: string }>(path, body)).body;
    const item = "/api/subtasks/" + task.id;
    assert.deepEqual((await b.get<TeamTodo[]>(url)).body[0]!.subtasks, [
      { ...task, ...body, done: false },
    ]);
    await Promise.all([b.patch(item, { done: true }), a.patch(item, { title: "发公告" })]);
    assert.deepEqual((await list())[0]!.subtasks, [
      { ...task, title: "发公告", assigneeId: member.id, done: true },
    ]);
    await b.patch(item, { done: false, assigneeId: null });
    assert.deepEqual((await list())[0]!.subtasks, [
      { ...task, title: "发公告", assigneeId: null, done: false },
    ]);
    await a.patch(item, { assigneeId: member.id });
    await a.delete("/api/members/" + member.id);
    assert.equal((await list())[0]!.subtasks[0]!.assigneeId, null);
    await a.delete(item);
    assert.deepEqual((await list())[0]!.subtasks, []);
    assert.deepEqual((await a.patch(item, { done: true })).body, { error: "没有这条子任务" });
    assert.equal(notices(), 7);
  });
});
