import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, Chat, TagLibrary } from "@minibot/protocol/api";
import { compileDoc } from "@minibot/doc";
import { quotation } from "@minibot/doc/examples";
import { files, deliverables } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("团队内容标签", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("成员共享标签，重复添加不会覆盖，删除标签保留内容和其他标签", async () => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    const path = "/api/tags";
    assert.equal((await b.get(path)).status, 401);
    const password = "correct horse";
    await a.post("/api/setup", { name: "小张", email: "a@example.com", password });
    const invite = (await a.post<Invite>("/api/invites")).body;
    await b.post(`/api/invites/${invite.token}/accept`, {
      name: "小王",
      email: "b@example.com",
      password,
    });
    const chat = (await a.post<Chat>("/api/chats", { name: "发布讨论" })).body;
    const read = async () => (await b.get<TagLibrary>(path)).body;
    const create = (name: string) => a.post(path, { action: "create", name, color: "blue" });
    assert.equal((await create(" ")).status, 400);
    assert.equal((await create("发布")).status, 200);
    assert.equal((await create(" 发布 ")).status, 409);
    await create("文案");
    const { tags } = await read();
    assert.equal(tags.length, 2);
    const assign = { action: "assign", kind: "chat", target: chat.id, active: true };
    for (const { id } of tags) assert.equal((await a.post(path, { ...assign, id })).status, 200);
    const id = tags[0]!.id;
    await b.post(path, { ...assign, id });
    assert.equal((await a.post(path, { ...assign, id, target: "gone" })).status, 404);
    const item = async () => (await read()).items.find((i) => i.id === chat.id)!;
    assert.equal((await item()).tagIds.length, 2);
    await b.post(path, { action: "edit", id, name: "公告", color: "green" });
    assert.deepEqual(
      (await a.get<TagLibrary>(path)).body.tags.find((tag) => tag.id === id),
      { id, name: "公告", color: "green" },
    );
    const doc = (
      await a.post<{ id: string }>("/api/docs/import", { snapshot: compileDoc(quotation) })
    ).body;
    const [file, orphan] = await t.db
      .insert(files)
      .values(["清单", "未发送"].map((name) => ({ name, mime: "text/plain", size: 10 })))
      .returning();
    await t.db.insert(deliverables).values({ fileId: file!.id, botId: "gone", botName: "采购" });
    assert.equal(
      (await a.post(path, { ...assign, id, kind: "file", target: orphan!.id })).status,
      404,
    );
    for (const [kind, target] of [
      ["doc", doc.id],
      ["file", file!.id],
    ]) {
      assert.equal((await a.post(path, { ...assign, id, kind, target })).status, 200);
    }
    assert.deepEqual(
      (await read()).items.filter((i) => i.tagIds.includes(id)).map((i) => i.kind),
      ["chat", "doc", "file"],
    );
    await a.post(path, { action: "delete", id });
    assert.deepEqual(
      (await read()).items.filter((i) => i.kind !== "chat").map((i) => [i.title, i.tagIds]),
      [
        [quotation.title, []],
        ["清单", []],
      ],
    );
    assert.deepEqual((await item()).tagIds, [tags[1]!.id]);
    await b.post(path, { ...assign, id: tags[1]!.id, active: false });
    assert.deepEqual((await item()).tagIds, []);
  });
});
