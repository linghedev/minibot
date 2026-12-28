import assert from "node:assert/strict";
import { describe, test } from "node:test";
import type { Bot, KnowledgeBase, KnowledgeChunk, MessagePage } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { joinRunner } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { pageText, extract } from "./extract.ts";
import { splitText, termsOf } from "./search.ts";

test("解析网页标题和正文，排除脚本样式", () => {
  assert.deepEqual(
    pageText(
      "<title>A &amp; B</title><style>hidden</style><p>轮值</p><script>bad()</script><p>周二</p>",
    ),
    { name: "A & B", text: "轮值\n周二" },
  );
});
test("中英文归一化和片段重叠", () => {
  assert.deepEqual(termsOf("miniBot 备份备份"), ["minibot", "备份", "份备"]);
  const parts = splitText("甲".repeat(359) + "备份");
  assert.equal(parts.length, 2);
  assert.ok(parts[1]!.terms.includes("备份"));
});
test("从 PDF 的文字层读取内容", async () => {
  const stream = "BT /F1 12 Tf 50 700 Td (Release Guide) Tj ET";
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 4 0 R >> >> /Contents 5 0 R >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
  ];
  let pdf = "%PDF-1.4\n";
  const offsets = objects.map((obj, i) => {
    const offset = pdf.length;
    pdf += `${i + 1} 0 obj\n${obj}\nendobj\n`;
    return String(offset).padStart(10, "0") + " 00000 n \n";
  });
  pdf += `xref\n0 6\n0000000000 65535 f \n${offsets.join("")}trailer\n<< /Size 6 /Root 1 0 R >>\nstartxref\n${pdf.length}\n%%EOF`;
  const result = await extract({
    kind: "pdf",
    name: "guide.pdf",
    data: Buffer.from(pdf).toString("base64"),
  });
  assert.match(result.text, /Release Guide/);
});
describe("共享知识库", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("跨 Bot 绑定、回复出处、解除绑定、删除索引和编辑记忆", async () => {
    const deps = await testDeps(t.db);
    const web = testClient(deps.http);
    assert.equal((await web.get("/api/knowledge")).status, 401);
    const runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    await web.post("/api/setup", {
      name: "小李",
      email: "li@example.com",
      password: "correct horse",
    });
    const create = async (name: string) =>
      (await web.post<Bot>("/api/bots", { name, model: "faux/m" })).body;
    const a = await create("甲"),
      b = await create("乙");
    const base = (await web.post<{ id: string }>("/api/knowledge", { name: "团队手册" })).body;
    const path = "/api/knowledge/" + base.id;
    assert.equal(
      (await web.post(path + "/documents", { kind: "url", url: "file:///tmp/doc" })).status,
      400,
    );
    const doc = await web.post<{ id: string }>(path + "/documents", {
      kind: "text",
      name: "运维.md",
      text: "# 备份\n每周三存到冷库",
    });
    assert.equal(doc.status, 200, JSON.stringify(doc.body));
    const detail = "/api/knowledge/documents/" + doc.body.id;
    assert.match((await web.get<KnowledgeChunk[]>(detail)).body[0]!.content, /冷库/);
    const bind = async (bot: Bot, bound: boolean) =>
      assert.equal((await web.patch(path + "/bindings", { botId: bot.id, bound })).status, 200);
    const ask = async (bot: Bot, hit: boolean, text = "备份时间是什么？") => {
      const url = "/api/chats/" + bot.chatId + "/messages";
      assert.equal((await web.post(url, { text })).status, 200);
      const job = runner.sent.filter((m) => m.type === "job").at(-1)!;
      assert.equal(job.prompt.includes("以下是本次检索"), hit);
      if (hit) assert.match(job.prompt, /冷库/);
      assert.equal((await web.patch("/api/bots/" + bot.id, { memory: "忙碌" })).status, 409);
      runner.receive({
        type: "event",
        jobId: job.jobId,
        seq: 1,
        event: { kind: "text", text: "已回答" },
      });
      runner.receive({ type: "done", jobId: job.jobId, seq: 2, status: "succeeded" });
      await deps.runs.settled();
      const reply = (await web.get<MessagePage>(url)).body.messages.at(-1)!;
      assert.equal(/运维.md.*冷库/s.test(JSON.stringify(reply.parts)), hit);
      return job;
    };
    await bind(a, true);
    await ask(b, false);
    const edited = await web.patch<Bot>("/api/bots/" + a.id, { memory: "- 优先中文" });
    assert.ok(edited.body.memoryUpdatedAt);
    assert.equal((await ask(a, true)).botMemory, "- 优先中文");
    await bind(b, true);
    assert.equal((await web.get<KnowledgeBase[]>("/api/knowledge")).body[0]!.botIds.length, 2);
    await ask(b, true);
    await ask(a, false, "天气预报");
    await bind(a, false);
    await ask(a, false);
    assert.equal((await web.delete(detail)).status, 200);
    assert.equal((await web.get(detail)).status, 404);
    await ask(b, false);
  });
});
