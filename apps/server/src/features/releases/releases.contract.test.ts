/** 用真实数据库确认草稿不落库、日期筛选、并发更新和旧版本保留。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Release, ReleaseDraft } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { compileDoc, manifestOf } from "@minibot/doc";
import {
  channels,
  messages,
  documents,
  docNodes,
  files,
  deliverables,
} from "#core/db/schema/index.ts";
describe("发布说明", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("选取消息、确认发布并保留历史", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    const url = "/api/releases";
    assert.equal((await web.get(url)).status, 401);
    await web.post("/api/setup", {
      name: "成员",
      email: "member@example.com",
      password: "correct horse",
    });
    await t.db.insert(channels).values({ id: "chat", name: "发布组" });
    await t.db.insert(messages).values({
      id: "msg",
      channelId: "chat",
      authorKind: "member",
      authorId: "member",
      createdAt: new Date(1000),
      parts: [
        {
          kind: "text",
          text: "新增导出。优化搜索。修复错位。已知问题：暂不支持离线。请修复登录",
        },
      ],
    });
    const draft = async (scope: unknown) =>
      (await web.post<ReleaseDraft>(url + "/draft", scope)).body.items;
    assert.deepEqual(await draft({ start: 0, end: 1000 }), []);
    const doc = compileDoc({ title: "检索说明", source: "修复中文检索遗漏" }, "doc");
    const author = { botId: "bot", botName: "助手" };
    const metadata = { ...author, manifest: manifestOf(doc), seq: 1, deliveredAt: new Date() };
    await t.db.insert(documents).values([
      { ...metadata, id: "doc" },
      { ...metadata, id: "trash", trashedAt: new Date() },
    ]);
    await t.db
      .insert(docNodes)
      .values(Object.entries(doc.nodes).map(([nodeId, node]) => ({ docId: "doc", nodeId, node })));
    await t.db
      .insert(files)
      .values({ id: "file", name: "指南.md", mime: "text/markdown", size: 1 });
    await t.db.insert(deliverables).values({ ...author, fileId: "file", note: "新增迁移指南" });
    const sources = (await web.get<{ id: string }[]>(url + "/sources")).body;
    assert.ok(!sources.some((s) => s.id === "trash"));
    const mixed = await draft({
      sources: [
        { kind: "文档", id: "doc" },
        { kind: "成果", id: "file" },
      ],
    });
    assert.deepEqual(
      mixed.map((i) => [i.source?.id, i.text]),
      [
        ["file", "新增迁移指南"],
        ["doc", "修复中文检索遗漏"],
      ],
    );
    const items = await draft({ sources: [{ kind: "对话", id: "chat" }] });
    assert.deepEqual(
      items.map((i) => i.section),
      ["新增", "改进", "修复", "已知问题"],
    );
    assert.equal(items[0]?.source?.messageId, "msg");
    assert.deepEqual((await web.get(url)).body, []);
    assert.equal((await web.post(url, { title: "空", items: [] })).status, 400);
    const first = (await web.post<Release>(url, { title: "初版", items })).body;
    const edit = { title: "定稿", items: items.slice(1), base: { id: first.id, version: 1 } };
    const results = await Promise.all([web.post(url, edit), web.post(url, edit)]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    assert.deepEqual(
      (await web.get<Release[]>(url)).body.map((v) => [v.title, v.version, v.items.length]),
      [
        ["定稿", 2, 3],
        ["初版", 1, 4],
      ],
    );
  });
});
