import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, Retro, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队回顾", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("并发收集、匿名合并、指定负责人和正式回顾", async () => {
    const { http } = await testDeps(t.db);
    const host = testClient(http),
      guest = testClient(http);
    const path = "/api/retros";
    assert.equal((await guest.get(path)).status, 401);
    await host.post("/api/setup", {
      name: "主持人",
      email: "host@example.com",
      password: "testpassword",
    });
    const { token } = (await host.post<Invite>("/api/invites")).body;
    const { member } = (
      await guest.post<SignedIn>(`/api/invites/${token}/accept`, {
        name: "林林",
        email: "lin@example.com",
        password: "testpassword",
      })
    ).body;
    const draft = { title: "迭代", start: "2026-12-01", end: "2026-12-14" };
    assert.equal((await host.post(path, { ...draft, end: "2026-11-30" })).status, 400);
    const { id } = (await host.post<Retro>(path, draft)).body;
    const url = path + "/" + id;
    const add = { op: "add", kind: "improve", anonymous: true, text: "完善文档" };
    assert.deepEqual((await host.patch(url, { op: "publish", version: 0 })).body, {
      error: "请先添加回顾内容",
    });
    assert.deepEqual((await guest.patch(url, { ...add, text: "   " })).body, {
      error: "请填写内容",
    });
    await Promise.all([guest.patch(url, add), host.patch(url, { ...add, anonymous: false })]);
    const [row] = (await host.get<Retro[]>(path)).body;
    assert.equal(row!.entries.length, 2);
    assert.ok(row!.entries.some((e) => e.author === null));
    assert.ok(!JSON.stringify(row).includes(member.id));
    assert.ok(!JSON.stringify(row).includes(member.name));
    const edit = {
      op: "edit",
      id: row!.entries[0]!.id,
      mergeId: row!.entries[1]!.id,
      kind: "action",
      ownerId: member.id,
      status: "doing",
      version: 2,
      text: "补齐安装文档",
    };
    assert.equal((await guest.patch(url, edit)).status, 400);
    assert.equal((await host.patch(url, { ...edit, ownerId: "missing" })).status, 400);
    assert.deepEqual((await host.patch(url, { ...edit, mergeId: edit.id })).body, {
      error: "请选择同一分类的另一条内容",
    });
    const merged = (await host.patch<Retro>(url, edit)).body;
    assert.equal(merged.entries.length, 1);
    assert.deepEqual(merged.entries[0], {
      id: edit.id,
      text: edit.text,
      kind: "action",
      count: 2,
      author: null,
      status: "doing",
      owner: { id: member.id, name: member.name },
    });
    assert.equal((await guest.patch(url, { op: "publish", version: 3 })).status, 400);
    assert.equal((await host.patch(url, { op: "publish", version: 2 })).status, 409);
    assert.equal(
      (await host.patch<Retro>(url, { op: "publish", version: 3 })).body.published,
      true,
    );
    assert.equal((await guest.patch(url, add)).status, 409);
    assert.equal((await host.patch(url, { ...edit, version: 4 })).status, 409);
    assert.deepEqual((await guest.get(path)).body, [{ ...merged, published: true, version: 4 }]);
  });
});
