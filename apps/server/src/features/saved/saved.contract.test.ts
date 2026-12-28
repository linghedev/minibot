/** 两个登录会话验证个人标记、团队可见性和修改权限。 */
import { compileDoc } from "@minibot/doc";
import { launchReport } from "@minibot/doc/examples";
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Invite, Chat, Message, SavedItem } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
describe("稍后处理与收藏", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("个人记录隔离，团队收藏仅创建者能修改，重复标记保留处理状态", async () => {
    const { http } = await testDeps(t.db);
    const a = testClient(http),
      b = testClient(http);
    assert.equal((await b.get("/api/saved")).status, 401);
    await a.post("/api/setup", { name: "甲", email: "a@example.com", password: "correct horse" });
    const { token } = (await a.post<Invite>("/api/invites")).body;
    await b.post("/api/invites/" + token + "/accept", {
      name: "乙",
      email: "b@example.com",
      password: "battery staple",
    });
    const chat = (await a.post<Chat>("/api/chats", { name: "项目讨论" })).body;
    const { id } = (
      await a.post<Message>("/api/chats/" + chat.id + "/messages", { text: "核对清单" })
    ).body;
    const target = { kind: "message", id };
    const save = (mode: string, note = " 核对数量 ") =>
      a.post("/api/saved", { target, mode, note });
    const list = async (client: typeof a) => (await client.get<SavedItem[]>("/api/saved")).body;
    assert.equal((await save("later", "字".repeat(241))).status, 400);
    assert.equal((await save("later")).status, 200);
    assert.deepEqual(await list(b), []);
    const [item] = await list(a);
    assert.equal(item?.title, "核对清单");
    assert.equal(item.source, "项目讨论");
    assert.equal(item.note, "核对数量");
    const path = "/api/saved/" + item.id;
    assert.equal((await a.patch(path, { done: true })).status, 200);
    await save("private");
    assert.deepEqual(await list(b), []);
    await save("team", "共同核对");
    assert.deepEqual(await list(b), [{ ...item, done: true, mode: "team", note: "共同核对" }]);
    assert.equal((await b.patch(path, { done: false })).status, 404);
    assert.equal((await b.delete(path)).status, 404);
    await b.post("/api/saved", { target, mode: "later", note: "自己看" });
    await save("private");
    assert.equal((await list(b)).length, 1);
    assert.equal((await a.delete(path)).status, 200);
    assert.deepEqual(await list(a), []);
    assert.equal((await list(b))[0]?.note, "自己看");
    const imported = await a.post<{ id: string }>("/api/docs/import", {
      snapshot: compileDoc(launchReport),
    });
    const doc = { kind: "doc", id: imported.body.id };
    const task = { ...doc, kind: "task", dataset: "tasks", row: "rotate" };
    for (const source of [doc, task]) {
      assert.equal(
        (await a.post("/api/saved", { target: source, mode: "private", note: "" })).status,
        200,
      );
    }
    assert.deepEqual(
      (await list(a)).map((i) => i.title).toSorted(),
      ["知识库上线进度", "修正 8 张旋转扫描件"].toSorted(),
    );
    for (const missing of [
      { ...task, row: "gone" },
      { kind: "file", id: "missing" },
    ]) {
      assert.equal(
        (await a.post("/api/saved", { target: missing, mode: "later", note: "" })).status,
        404,
      );
    }
  });
});
