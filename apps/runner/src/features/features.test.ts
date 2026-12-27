/** 验证任务工具的注册顺序和发送到 server 之前的参数校验。 */
import { mkdtemp, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import type { Job } from "@minibot/protocol";
import { type FeatureContext, jobTools, prepare } from "./features.ts";

const job: Job = {
  type: "job",
  jobId: "j1",
  sessionId: "s1",
  token: "t",
  bot: { id: "b1", name: "主机", prompt: "" },
  model: { provider: "p", id: "m", contextWindow: 1000 },
  teamMemory: "",
  botMemory: "",
  skills: [],
  mcpTools: [],
  attachments: [],
  prompt: "hi",
};

test("每次任务的工具：四个基本工具在前，之后是各功能登记的；routine 经 call 交给 server", async () => {
  const sent: unknown[] = [];
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    call: async (tool, args) => {
      sent.push([tool, args]);
      return { content: "两条" };
    },
  };
  const tools = jobTools(ctx);
  assert.deepEqual(
    tools.map((t) => t.name),
    ["bash", "read", "write", "edit", "routine", "deliver", "doc", "skill", "mcp", "team_memory"],
  );
  const byName = (name: string) => tools.find((t) => t.name === name)!;
  assert.equal(await byName("routine").execute({ action: "list" }), "两条");
  assert.equal(await byName("team_memory").execute({ action: "read" }), "两条");
  assert.deepEqual(sent, [
    ["routine", { action: "list" }],
    ["team_memory", { action: "read" }],
  ]);
  assert.deepEqual(await prepare(ctx), { text: "", images: [] });
});

test("文档导出只选一份来源，卡片绑定本次调用，不接受模型指定其他调用", async () => {
  const sent: unknown[] = [];
  const doc = jobTools({
    job,
    serverUrl: "http://s",
    call: async (_name, args) => {
      sent.push(args);
      return { content: "已交付" };
    },
  }).find((tool) => tool.name === "doc")!;
  const op = "export";
  const document = { title: "周报", source: "已确认" };
  await doc.execute({ op, docId: "report", args: { toolCallId: "伪造" } }, undefined, "first");
  await doc.execute(
    { op, args: { document, format: "md", fileName: "report.md" } },
    undefined,
    "next",
  );
  assert.deepEqual(sent[0], { op, docId: "report", toolCallId: "first" });
  assert.equal((sent[1] as { toolCallId: string }).toolCallId, "next");
  await assert.rejects(doc.execute({ op }, undefined, "none"), /二选一/);
  await assert.rejects(
    doc.execute({ op, docId: "report", args: { document } }, undefined, "both"),
    /二选一/,
  );
  await assert.rejects(
    doc.execute(
      { op, docId: "report", args: { format: "md", fileName: "report.mdoc" } },
      undefined,
      "bad",
    ),
    /不一致/,
  );
  assert.equal(sent.length, 2);
});

test("文档工具读取技能样例和本地参数文件，提前拦住不完整操作、超大文件和冲突 ID", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "minibot-doc-tool-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const sent: unknown[] = [];
  const feature = jobTools({
    job,
    serverUrl: "http://s",
    call: async (name, args) => {
      assert.equal(name, "doc");
      sent.push(args);
      return { content: "ok" };
    },
  }).find((v) => v.name === "doc")!;
  const guide = await readFile(
    new URL("../../skills/minibot/references/doc.md", import.meta.url),
    "utf8",
  );
  const example = JSON.parse(/```json\s*([\s\S]*?)```/.exec(guide)![1]!) as Record<string, unknown>;
  assert.equal(await feature.execute(example), "ok");
  const path = join(dir, "数据.json");
  const query = { query: { dataset: "tasks", columns: ["title", "status"], limit: 5 } };
  await writeFile(path, JSON.stringify(query));
  await feature.execute({ op: "query", docId: "report", path });
  assert.deepEqual(sent[1], { op: "query", docId: "report", ...query });
  await assert.rejects(feature.execute({ op: "patch", docId: "d", path, args: {} }), /二选一/);
  await assert.rejects(
    feature.execute({ op: "read", docId: "d", args: { docId: "other" } }),
    /重复/,
  );
  await assert.rejects(feature.execute({ op: "query", docId: "d", query }), /放在 args/);
  await assert.rejects(
    feature.execute({ op: "patch", docId: "d", args: { ops: [] } }),
    /文档参数有误/,
  );
  await assert.rejects(
    feature.execute({
      op: "query",
      docId: "d",
      args: { query: { dataset: "tasks", limit: 99999 } },
    }),
    /limit/,
  );
  await writeFile(path, "x".repeat(1_000_001));
  await assert.rejects(feature.execute({ op: "query", docId: "d", path }), /1 MB/);
  assert.equal(sent.length, 2);
});
