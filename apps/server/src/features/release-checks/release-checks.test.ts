/** 从登录接口到归档回看，验证版本冲突、署名和结束条件。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, ReleaseCheck } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("发布检查", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员只能结束非空且全部完成的清单，归档后保留备注和署名", async () => {
    const { http } = await testDeps(t.db);
    const web = testClient(http);
    const path = "/api/release-checks";
    assert.equal((await web.get(path)).status, 401);
    await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "test password",
    });
    const colleague = testClient(http);
    const {
      body: { token },
    } = await web.post<Invite>("/api/invites");
    await colleague.post(`/api/invites/${token}/accept`, {
      name: "小徐",
      email: "xu@example.com",
      password: "other password",
    });
    const create = { kind: "create", title: "v1", date: "2027-01-01", template: true };
    assert.equal((await web.post(path, { ...create, date: "2027-02-29" })).status, 400);
    assert.equal((await web.post<ReleaseCheck>(path, create)).body.items.length, 4);
    const { id } = (await web.post<ReleaseCheck>(path, { ...create, template: false })).body;
    const save = (revision: number, kind: string, extra: object = {}) =>
      web.post<ReleaseCheck>(path, { id, revision, kind, ...extra });
    assert.equal((await save(0, "finish")).status, 409);
    const fields = { title: "核对版本", required: false, note: "" };
    const results = await Promise.all([save(0, "add", { fields }), save(0, "add", { fields })]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    const itemId = results.find((r) => r.status === 200)!.body.items[0]!.id;
    assert.equal((await save(1, "finish")).status, 409);
    const checked = (
      await colleague.post<ReleaseCheck>(path, {
        id,
        revision: 1,
        kind: "check",
        itemId,
        done: true,
      })
    ).body.items[0]!.checked;
    assert.equal(checked?.name, "小徐");
    assert.ok(checked.at);
    await save(2, "edit", { itemId, fields: { ...fields, note: "已复核" } });
    const closed = (await save(3, "finish")).body;
    assert.ok(closed.finishedAt);
    assert.equal(closed.items[0]!.note, "已复核");
    assert.deepEqual(closed.items[0]!.checked, checked);
    assert.equal((await save(4, "remove", { itemId })).status, 409);
    assert.deepEqual(
      (await web.get<ReleaseCheck[]>(path)).body.find((r) => r.id === id),
      closed,
    );
  });
});
