/** 两个登录会话共享工时，越权写入不改变数据也不广播。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, SignedIn, TimeLog } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket } from "#testing/runner.ts";

describe("团队工时", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("按登录身份写入，共享列表和变更通知，只允许本人修改和删除", async () => {
    const deps = await testDeps(t.db);
    const a = testClient(deps.http),
      b = testClient(deps.http);
    const path = "/api/time-logs";
    assert.equal((await b.get(path)).status, 401);
    const owner = (
      await a.post<SignedIn>("/api/setup", {
        name: "小林",
        email: "lin@example.com",
        password: "long password",
      })
    ).body.member;
    const invite = (await a.post<Invite>("/api/invites")).body;
    const joined = await b.post<SignedIn>("/api/invites/" + invite.token + "/accept", {
      name: "小陈",
      email: "chen@example.com",
      password: "another password",
    });
    const session = await deps.authenticate(joined.setCookie[0]!.split(";")[0]!);
    assert.ok(session);
    const page = new FakeSocket();
    deps.events.attach(page.asWebSocket(), session);
    const body = { date: "2026-12-28", item: "文档", minutes: 90, note: "补充示例" };
    for (const invalid of [
      { date: "2026-02-29" },
      { item: " " },
      { minutes: 0 },
      { minutes: 1.5 },
      { minutes: 1441 },
    ]) {
      assert.equal((await a.post(path, { ...body, ...invalid })).status, 400);
    }
    assert.equal((await a.post(path, { ...body, memberId: joined.body.member.id })).status, 200);
    const list = async () => (await b.get<TimeLog[]>(path)).body;
    const [row] = await list();
    assert.ok(row);
    assert.deepEqual(row, { ...body, id: row.id, memberId: owner.id, memberName: owner.name });
    const url = path + "/" + row.id;
    const edit = { ...body, minutes: 45 };
    for (const res of [await b.put(url, edit), await b.delete(url)]) {
      assert.equal(res.status, 404);
      assert.deepEqual(res.body, { error: "找不到你填写的这条工时" });
    }
    assert.deepEqual(await list(), [row]);
    assert.equal((await a.put(url, edit)).status, 200);
    assert.deepEqual(await list(), [{ ...row, ...edit }]);
    assert.equal((await a.delete(url)).status, 200);
    assert.deepEqual(await list(), []);
    assert.deepEqual(
      page.sent,
      Array.from({ length: 3 }, () => ({ type: "changed", resource: "time-logs" })),
    );
  });
});
