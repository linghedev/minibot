/** 用两个独立登录会话验证共创位置、并发写入和建议与正文的隔离。 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { randomUUID } from "node:crypto";
import { compileDoc } from "@minibot/doc";
import type { Bot, DocPage, Invite, UsageReport } from "@minibot/protocol/api";
import { fauxProvider, fauxAssistantMessage, fauxText } from "@earendil-works/pi-ai";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { testModels } from "#testing/models.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";

describe("文档共创", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("生成建议不提交，旧版本无法覆盖新正文，其他段落独立保存", async () => {
    const models = await testModels();
    const faux = fauxProvider({ provider: "canvas", models: [{ id: "demo" }] });
    models.registerNativeProvider(faux.provider);
    let request = "";
    faux.setResponses([
      (context) => {
        request = JSON.stringify(context);
        return fauxAssistantMessage(fauxText("已完成"));
      },
    ]);
    const { http } = await testDeps(t.db, { models });
    const a = testClient(http),
      b = testClient(http);
    const password = "testsecret1";
    await a.post("/api/setup", { name: "小李", email: "li@example.com", password });
    const invite = await a.post<Invite>("/api/invites");
    await b.post("/api/invites/" + invite.body.token + "/accept", {
      name: "小王",
      email: "wang@example.com",
      password,
    });
    const bot = await a.post<Bot>("/api/bots", {
      name: "编辑",
      model: "canvas/demo",
      prompt: "负责周报",
    });
    const imported = await a.post<{ id: string }>("/api/docs/import", {
      snapshot: compileDoc({ title: "周报", source: "仅供团队参考。已经完成了。" }),
    });
    const url = "/api/docs/" + imported.body.id;
    const read = async () => (await a.get<DocPage>(url)).body.snapshot;
    const nodeId = (await read()).roots[0]!;
    await a.post(url + "/presence", { session: "a", nodeId });
    assert.deepEqual((await b.post(url + "/presence", { session: "b", nodeId: null })).body, {
      writable: true,
      peers: [{ name: "小李", nodeId }],
    });
    const suggestion = await b.post(url + "/suggest", {
      botId: bot.body.id,
      selection: "已经完成了",
      task: "缩短",
      reference: "",
    });
    assert.deepEqual(suggestion.body, { text: "已完成" });
    const billed = await a.get<UsageReport>("/api/usage?period=today&botId=" + bot.body.id);
    assert.equal(billed.body.total.runs, 1);
    assert.ok(billed.body.total.input > 0 && billed.body.total.output > 0);
    assert.equal(billed.body.total.selections, 0);
    assert.match(request, /负责周报/);
    assert.match(request, /已经完成了/);
    assert.doesNotMatch(request, /仅供团队参考/);
    assert.equal((await read()).seq, 1);
    const original = {
      nodeId,
      version: 1,
      text: "仅供团队参考。已完成。",
      idempotencyKey: randomUUID(),
    };
    const results = await Promise.all([
      a.post(url + "/canvas", original),
      b.post(url + "/canvas", { ...original, text: "另一版", idempotencyKey: randomUUID() }),
    ]);
    assert.deepEqual(results.map((r) => r.status).toSorted(), [200, 409]);
    const saved = await read();
    assert.equal(saved.seq, 2);
    assert.equal(
      saved.nodes[nodeId]?.props.text,
      results[0]?.status === 200 ? original.text : "另一版",
    );
    assert.equal(
      (
        await b.post(url + "/canvas", {
          nodeId: null,
          version: 2,
          text: "|项目|数量|\n|---|---|\n|开发|8|",
          idempotencyKey: randomUUID(),
        })
      ).status,
      200,
    );
    const resolved = {
      ...original,
      version: 2,
      text: "合并后的段落",
      idempotencyKey: randomUUID(),
    };
    for (let n = 0; n < 2; n++)
      assert.deepEqual((await a.post(url + "/canvas", resolved)).body, { seq: 4 });
    const final = await read();
    assert.equal(final.nodes[nodeId]?.props.text, resolved.text);
    assert.match(final.nodes[final.roots[1]!]!.props.text!, /开发/);
    assert.equal((await a.post(url + "/canvas", { ...resolved, text: "不同的请求" })).status, 409);
    assert.equal((await b.post(url + "/canvas", { ...resolved, text: "   " })).status, 400);
    assert.equal(
      (await a.post(url + "/manage", { op: "permissions", access: { writers: [] } })).status,
      200,
    );
    assert.deepEqual((await a.post(url + "/presence", { session: "a", nodeId })).body, {
      writable: false,
      peers: [],
    });
    assert.equal(
      (await a.post(url + "/canvas", { ...resolved, idempotencyKey: randomUUID() })).status,
      400,
    );
    assert.equal(
      (
        await b.post(url + "/suggest", {
          botId: bot.body.id,
          selection: "正文",
          task: "缩短",
          reference: "",
        })
      ).status,
      400,
    );
    assert.equal((await read()).seq, 4);
  });
});
