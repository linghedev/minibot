/** 验证任务工具的注册顺序和发送到 server 之前的参数校验。 */
import { mkdtemp, mkdir, symlink, writeFile, rm, readFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { APP_ACTIONS, appArgsSchema, type Done, type Job } from "@minibot/protocol";
import type { FeatureContext } from "./features.ts";
import { workspaceIsolationAvailable } from "#tools/bash.ts";
const home = await mkdtemp(join(tmpdir(), "minibot-features-"));
process.env.MINIBOT_HOME = home;
after(() => rm(home, { recursive: true, force: true }));
const { jobTools, prepare } = await import("./features.ts");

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
  const names = tools.map((t) => t.name);
  if (workspaceIsolationAvailable()) {
    assert.deepEqual(names.slice(0, 4), ["bash", "read", "write", "edit"]);
    assert.ok(names.includes("deliver"));
  } else {
    for (const tool of ["bash", "read", "write", "edit", "deliver"])
      assert.ok(!names.includes(tool));
  }
  for (const tool of ["routine", "doc", "skill", "mcp", "team_memory"])
    assert.ok(names.includes(tool));
  const byName = (name: string) => tools.find((t) => t.name === name)!;
  assert.equal(await byName("routine").execute({ action: "list" }), "两条");
  assert.equal(await byName("team_memory").execute({ action: "read" }), "两条");
  assert.deepEqual(sent, [
    ["routine", { action: "list" }],
    ["team_memory", { action: "read" }],
  ]);
  assert.deepEqual(await prepare(ctx), { text: "", images: [] });
});

test("应用工具只在成员任务开放，拒绝指定操作者、本机路径和重复文件", async () => {
  const sent: unknown[] = [];
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    call: async (name, args) => {
      sent.push([name, args]);
      return { content: "预览地址" };
    },
  };
  assert.ok(!jobTools(ctx).some((tool) => tool.name === "app"));
  const app = jobTools({ ...ctx, job: { ...job, apps: true } }).find(
    (tool) => tool.name === "app",
  )!;
  assert.deepEqual(app.policy, { execution: "sequential", replay: "never", visibility: "summary" });
  assert.deepEqual(
    new Set(APP_ACTIONS),
    new Set(appArgsSchema.options.map((option) => option.shape.action.value)),
  );
  const file = { path: "server.ts", content: "export default {fetch(){}}" };
  const create = { action: "create", name: "任务", files: [file] };
  for (const extra of [
    { ownerId: "other" },
    { access: "public" },
    { files: [{ ...file, path: "../secret.ts" }] },
    { files: [file, file] },
    { command: "npm install" },
  ])
    await assert.rejects(app.execute({ ...create, ...extra }), /应用工具参数/);
  const id = crypto.randomUUID();
  for (const input of [
    { action: "create", name: "空模板" },
    { action: "edit", id },
    { action: "update", id, permissions: { ai: true } },
    { action: "test", id, path: "https://outside.invalid/api/list" },
    { action: "test", id, path: "/_tools/delete" },
  ])
    await assert.rejects(app.execute(input), /应用工具参数/);
  const actions = [
    create,
    { ...create, access: "private", publish: true },
    { action: "edit", id, files: [file] },
    { action: "preview", id, files: [file] },
    { action: "test", id, path: "/api/list" },
    { action: "deploy", id },
    { action: "rollback", id },
  ];
  for (const input of actions) assert.equal(await app.execute(input), "预览地址");
  assert.deepEqual(
    sent,
    actions.map((input) => ["app", input]),
  );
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

test(
  "文档工具读取技能样例和本地参数文件，提前拦住不完整操作、超大文件和冲突 ID",
  { skip: !workspaceIsolationAvailable() },
  async () => {
    const dir = join(home, "bots", "b1", "workspace");
    await mkdir(dir, { recursive: true });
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
    const example = JSON.parse(/```json\s*([\s\S]*?)```/.exec(guide)![1]!) as Record<
      string,
      unknown
    >;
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
    const marker = join(home, "private.json");
    await writeFile(marker, JSON.stringify(query));
    await symlink(marker, join(dir, "linked.json"));
    await assert.rejects(feature.execute({ op: "query", docId: "d", path: marker }), /超出/);
    await assert.rejects(
      feature.execute({ op: "query", docId: "d", path: "linked.json" }),
      /无法打开普通文件/,
    );
    assert.equal(sent.length, 2);
  },
);

for (const isolated of [true, false]) {
  test(
    `没有接入设备时 ${isolated ? "Bot 能在自己的工作区完成任务" : "隔离关闭也能问答"}`,
    { timeout: 15000, skip: isolated && !workspaceIsolationAvailable() },
    async (t) => {
      if (!isolated && process.getuid)
        t.mock.method(process as typeof process & { getuid: () => number }, "getuid", () => 0);
      const { createJobs } = await import("#jobs/jobs.ts");
      const events: string[] = [];
      const asked = new Set<string>();
      const requests = new Map<string, string>();
      const server = createServer(async (req, res) => {
        const key = req.headers.authorization!;
        const chunks = [];
        for await (const chunk of req) chunks.push(Buffer.from(chunk));
        const body = Buffer.concat(chunks).toString();
        requests.set(key, body);
        const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
        const write = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
        res.writeHead(200, { "content-type": "text/event-stream" });
        write({ type: "start" });
        if (isolated && !asked.has(key)) {
          asked.add(key);
          write({ type: "toolcall_start", contentIndex: 0, id: "write-once", toolName: "write" });
          write({
            type: "toolcall_delta",
            contentIndex: 0,
            delta: JSON.stringify({ path: "daily.txt", content: key }),
          });
          write({ type: "toolcall_end", contentIndex: 0 });
          write({ type: "done", reason: "toolUse", usage });
        } else {
          write({ type: "text_start", contentIndex: 0 });
          write({ type: "text_delta", contentIndex: 0, delta: "日报已完成" });
          write({ type: "text_end", contentIndex: 0 });
          write({ type: "done", reason: "stop", usage });
        }
        res.end();
      });
      await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      const running = new Map<string, (result: Done) => void>();
      const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const jobs = createJobs({
        serverUrl,
        machineName: "测试工作环境",
        call: async () => assert.fail("没有设备或其他远端工具调用"),
        send: (message) => {
          if (message.type === "done") running.get(message.jobId)?.(message);
          else if (message.event.kind === "text") events.push(message.event.text);
        },
      });
      const ids = [1, 2].map((i) => `daily-bot-${isolated ? "isolated" : "disabled"}-${i}`);
      const runs = ids.map(
        (id) =>
          new Promise<Done>((resolve) => {
            running.set(id, resolve);
            jobs.start({
              ...job,
              jobId: id,
              sessionId: "daily-session",
              token: id,
              bot: { ...job.bot, id },
              model: { ...job.model, provider: "faux", api: "faux", contextWindow: 100_000 },
            });
          }),
      );
      for (const result of await Promise.all(runs))
        assert.equal(result.status, "succeeded", JSON.stringify(result));
      assert.deepEqual(events.filter(Boolean), ["日报已完成", "日报已完成"]);
      for (const id of ids) {
        const path = join(home, "bots", id, "workspace", "daily.txt");
        if (isolated) {
          assert.equal(await readFile(path, "utf8"), "Bearer " + id);
          assert.match(requests.get("Bearer " + id)!, /toolResult/);
        } else {
          await assert.rejects(readFile(path), { code: "ENOENT" });
          assert.doesNotMatch(
            requests.get("Bearer " + id)!,
            /"name":"(?:bash|write|edit|deliver)"/,
          );
        }
      }
    },
  );
}

test("按关键词查完整记忆，只列出当前 Bot 和团队内的匹配行", async () => {
  const folder = join(home, "bots", job.bot.id);
  await mkdir(folder, { recursive: true });
  await writeFile(join(folder, "memory.md"), "暂存\n".repeat(220) + "偏好用上海时区");
  const ctx: FeatureContext = {
    job,
    serverUrl: "http://s",
    call: async () => ({ content: "榜单按太平洋时区统计" }),
  };
  const lookup = jobTools(ctx).find((t) => t.name === "memory_search")!;
  const data = JSON.parse(String(await lookup.execute({ query: "时区" })));
  assert.equal(data.bot[0].line, 221);
  assert.match(data.team[0].excerpt, /太平洋/);
  assert.deepEqual(JSON.parse(String(await lookup.execute({ scope: "bot", query: "没有" }))), {
    bot: [],
  });
  await assert.rejects(lookup.execute({ query: "偏好", path: "../outside" }), /关键词/);
});
