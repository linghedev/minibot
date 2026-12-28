/** 用登录接口验证批注归属、并发回复和版本隔离。 */
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { compileDoc } from "@minibot/doc";
import type { DocComment, DocPage } from "@minibot/protocol/api";
import { bots } from "#core/db/schema/index.ts";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("产物批注", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("只在对应在线文档里讨论，解决后可重新打开", async () => {
    const { http } = await testDeps(t.db);
    const web = testClient(http);
    await web.post("/api/setup", { name: "作者", email: "a@example.com", password: "testsecret1" });
    const [editor] = await t.db.insert(bots).values({ name: "周报编辑" }).returning();
    const create = async () =>
      "/api/docs/" +
      (
        await web.post<{ id: string }>("/api/docs/import", {
          snapshot: compileDoc({ title: "周报", source: "本周新增十人。" }),
        })
      ).body.id;
    const doc = await create();
    const path = doc + "/comments";
    const { snapshot } = (await web.get<DocPage>(doc)).body;
    const anchor = {
      nodeId: Object.keys(snapshot.nodes)[0],
      seq: snapshot.seq,
      quote: "十人",
      offset: 4,
    };
    const input = { op: "create", text: "@作者 @周报编辑 请注明来源", anchor };
    assert.equal((await testClient(http).get(path)).status, 401);
    assert.equal((await web.post(path, { ...input, anchor: { ...anchor, seq: 99 } })).status, 409);
    const { body: thread } = await web.post<DocComment>(path, input);
    assert.equal(thread.messages[0]?.author, "作者");
    assert.deepEqual(thread.messages[0]?.mentions?.members, [thread.messages[0]?.memberId]);
    assert.deepEqual(thread.messages[0]?.mentions?.bots, [editor!.id]);
    const reply = { op: "reply", id: thread.id, text: "已确认" };
    assert.equal((await web.post((await create()) + "/comments", reply)).status, 404);
    await Promise.all([web.post(path, reply), web.post(path, { ...reply, text: "附表见附件" })]);
    const resolve = { op: "resolve", id: thread.id, resolved: true };
    assert.equal((await web.post<DocComment>(path, resolve)).body.messages.length, 3);
    assert.equal((await web.post(path, reply)).status, 409);
    await web.post(path, { ...resolve, resolved: false });
    assert.equal((await web.get<DocComment[]>(path)).body[0]?.resolved, false);
    assert.equal((await web.get<DocPage>(doc)).body.snapshot.seq, anchor.seq);
  });
});
