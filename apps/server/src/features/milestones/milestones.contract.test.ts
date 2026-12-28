/** 两位团队成员通过接口共同维护里程碑，失败的写入不触发刷新。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Milestone, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队里程碑", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("跨成员新建、排序、编辑、删除与广播", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http);
    const b = testClient(deps.http);
    const url = "/api/milestones";
    assert.equal((await b.get(url)).status, 401);
    const setup = await a.post<SignedIn>("/api/setup", {
      name: "林",
      email: "lin@example.com",
      password: "correct horse",
    });
    const invite = await a.post<{ token: string }>("/api/invites");
    const login = await b.post<SignedIn>(`/api/invites/${invite.body.token}/accept`, {
      name: "杨",
      email: "yang@example.com",
      password: "correct horse",
    });
    const socket = new FakeSocket();
    deps.events.attach(
      socket.asWebSocket(),
      (await deps.authenticate(login.setCookie[0]!.split(";")[0]!))!,
    );
    const body = {
      name: " 发布 ",
      targetDate: "2028-02-29",
      ownerId: setup.body.member.id,
      description: "更新文档",
      status: "pending",
    };
    for (const [patch, error] of [
      [{ name: " " }, "请填写里程碑名称"],
      [{ targetDate: "2027-02-29" }, "请填写有效的目标日期"],
      [{ status: "late" }, "请选择里程碑状态"],
      [{ ownerId: "unknown" }, "找不到这位负责人，请重新选择"],
    ] as const) {
      const result = await a.post(url, { ...body, ...patch });
      assert.equal(result.status, 400);
      assert.deepEqual(result.body, { error });
    }
    const later = (await a.post<Milestone>(url, body)).body;
    assert.equal(later.name, "发布");
    const early = (
      await b.post<Milestone>(url, {
        ...body,
        name: "内测",
        ownerId: login.body.member.id,
        targetDate: "2027-12-31",
      })
    ).body;
    assert.deepEqual((await b.get(url)).body, [early, later]);
    const path = url + "/" + later.id;
    const update = { ...later, status: "completed", ownerId: login.body.member.id };
    assert.deepEqual((await b.put(path, update)).body, update);
    assert.deepEqual((await a.get(url)).body, [early, update]);
    assert.equal((await a.delete(path)).status, 200);
    assert.equal((await b.put(path, body)).status, 404);
    assert.equal((await b.delete(path)).status, 404);
    assert.deepEqual((await b.get(url)).body, [early]);
    assert.deepEqual(
      socket.sent.filter(
        (e) => e.type === "changed" && "resource" in e && e.resource === "milestones",
      ),
      Array.from({ length: 4 }, () => ({ type: "changed", resource: "milestones" })),
    );
    assert.equal((await a.delete(`/api/members/${login.body.member.id}`)).status, 200);
    assert.deepEqual((await a.get(url)).body, [{ ...early, ownerId: null }]);
  });
});
