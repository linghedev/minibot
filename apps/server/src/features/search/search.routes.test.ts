/** 用登录会话、真实文件和临时数据库验证搜索范围及建议。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { compileDoc } from "@minibot/doc";
import type { SearchResults } from "@minibot/protocol/api";
import {
  channels,
  deliverables,
  messages,
  skills,
  users,
  documents,
} from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("全局搜索", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只查已交付内容和正文，分组可定位，建议不包含草稿", async () => {
    const app = await testDeps(t.db);
    const web = testClient(app.http);
    assert.equal((await web.get("/api/search?q=海棠")).status, 401);
    await web.post("/api/setup", {
      name: "林辰",
      email: "demo@example.com",
      password: "testsecret1",
    });
    assert.equal((await web.get("/api/search?q=%20")).status, 400);
    const [member] = await t.db.select().from(users);
    const [group] = await t.db.insert(channels).values({ name: "产品组" }).returning();
    const [msg] = await t.db
      .insert(messages)
      .values({
        channelId: group!.id,
        authorKind: "member",
        authorId: member!.id,
        parts: [{ kind: "text", text: "海棠 75%_AB" }],
      })
      .returning();
    const search = async (q: string) =>
      (await web.get<SearchResults>("/api/search?q=" + encodeURIComponent(q))).body;
    const file = await app.files.save({
      name: "version.md",
      body: Buffer.from("海棠发布计划"),
      max: 1024,
    });
    await t.db
      .insert(deliverables)
      .values({ fileId: file.id, botId: "bot", botName: "运营", channelId: group!.id });
    await app.files.save({ name: "孤立附件.txt", body: Buffer.from("孤立附件"), max: 1024 });
    await t.db.insert(skills).values({ name: "release", description: "安排海棠发布" });
    const snapshot = compileDoc({ title: "会议记录", source: "预算留给海棠" });
    assert.equal((await web.post("/api/docs/import", { snapshot })).status, 200);
    const { nodes: _nodes, docId: _id, seq, datasets: _datasets, ...manifest } = snapshot;
    await t.db.insert(documents).values([
      { botId: "bot", botName: "运营", manifest: { ...manifest, title: "私密草稿" }, seq },
      {
        botId: "bot",
        botName: "运营",
        manifest: { ...manifest, title: "回收站文件" },
        seq,
        deliveredAt: new Date(),
        trashedAt: new Date(),
      },
    ]);
    const results = await search("海棠");
    assert.deepEqual(results.items.map((h) => h.kind).toSorted(), [
      "doc",
      "file",
      "group",
      "skill",
    ]);
    assert.equal(results.items.find((h) => h.kind === "file")?.context, "产品组");
    assert.equal((await search("75%_ab")).items[0]?.id, msg!.id);
    assert.equal((await search("Version")).items[0]?.kind, "file");
    assert.ok((await search("海棠错")).suggestions.includes("海棠"));
    assert.ok((await search("海堂")).suggestions.includes("海棠"));
    await t.db.insert(messages).values({
      channelId: group!.id,
      authorKind: "bot",
      authorId: "bot",
      parts: [
        {
          kind: "tool",
          id: "test",
          tool: "read",
          target: "工具参数不得索引",
          state: "ok",
          output: "工具结果不得索引",
        },
      ],
    });
    for (const q of ["私密草稿", "回收站文件", "孤立附件", "工具结果不得索引", "工具参数不得索引"])
      assert.deepEqual(await search(q), { items: [], suggestions: [] });

    const sameTime = new Date();
    const added = await t.db
      .insert(messages)
      .values(
        Array.from({ length: 55 }, (_, i) => ({
          channelId: group!.id,
          authorKind: "member" as const,
          authorId: member!.id,
          createdAt: sameTime,
          parts: [
            { kind: "text" as const, text: "前".repeat(300) + "分页海棠" + i + "后".repeat(300) },
          ],
        })),
      )
      .returning({ id: messages.id });
    const first = await search("海棠");
    const matching = first.items.filter((h) => h.kind === "group");
    assert.equal(matching.length, 50);
    assert.ok(matching.every((h) => h.snippet.includes("分页海棠") && h.snippet.length < 120));
    assert.equal(first.before, matching.at(-1)?.id);
    const second = await web.get<SearchResults>("/api/search?q=海棠&before=" + first.before);
    assert.equal(second.status, 200);
    assert.equal(second.body.before, undefined);
    assert.equal(second.body.items.length, 6);
    assert.deepEqual(
      [...matching, ...second.body.items].map((h) => h.id),
      [
        ...added
          .map((h) => h.id)
          .toSorted()
          .toReversed(),
        msg!.id,
      ],
    );
  });
});
