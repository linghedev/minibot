// M0 的端到端验证：真实的 runner 进程连上 hub，模型请求经 /api/stream 转发到 pi 的 faux 模型，不需要网络和凭证。
// 覆盖：两个 Bot 并发、四个工具、插话、停止、同一会话续接、会话文件里的工作日志、Bot 记忆、routine 工具经 call / result 到 server 再回来。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Message,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { type CallSource, createHub, type JobState } from "#core/hub/hub.ts";
import { skipWorkspaceFiles } from "./runner.ts";
import { createModels, findJobModel, streamHandler } from "#core/llm/llm.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-m0-"));
const file = join(home, "bots", "bot-a", "workspace", "a.txt");
const memories: [string, string][] = [];
const routineCalls: [CallSource, unknown][] = [];
// hub 只留着执行中的任务，结束的从 `onJobEnd` 收下来放在这里。
const ended = new Map<string, JobState>();
const hub = createHub(
  (hello) => {
    if (hello.credential === "m0-credential") return { ok: true, hello };
    if (hello.joinKey === "k") return { ok: true, hello, credential: "m0-credential" };
    return { ok: false, reason: "机器凭证不对" };
  },
  {
    onJobEnd: (job) => ended.set(job.id, job),
    onMemory: (botId, m) => memories.push([botId, m]),
    calls: {
      routine: async (source, args) => {
        routineCalls.push([source, args]);
        if (args.action !== "delete") return "已创建 r1，下次触发：明天 09:00";
        // 执行到一半时断开 runner 的连接，等它重连之后才返回：结果只能靠 runner 重发的那条 call 取回。
        for (const client of wss.clients) client.terminate();
        await until(() => hub.machines().length === 0);
        await until(() => hub.machines().length === 1);
        return "已删除 r1";
      },
    },
  },
);
const wss = new WebSocketServer({ noServer: true });
let runner: ChildProcess;
let close: () => void;
let model: NonNullable<ReturnType<typeof findJobModel>>;

const text = (m: Message) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 取第 i 项。这里取的都是按测试的步骤一定已经有的那一项，没有时抛错。
function nth<T>(items: readonly T[], i: number): T {
  const item = items[i];
  if (item === undefined) throw new Error(`没有第 ${i} 项`);
  return item;
}

const call = (name: string, args: Record<string, string | boolean>) =>
  fauxAssistantMessage(fauxToolCall(name, args), { stopReason: "toolUse" });

// 按「最后一条带 [标签] 的用户消息」决定扮演哪个 Bot，按它之后的工具结果数决定走到第几步。
function respond(messages: Message[]): AssistantMessage {
  const at = messages.findLastIndex((m) => m.role === "user" && /^\[\w+\]/.test(text(m)));
  const tag = text(nth(messages, at)).match(/^\[(\w+)\]/)![1];
  const rest = messages.slice(at + 1);
  const results = rest.filter((m) => m.role === "toolResult");
  const step = results.length;
  if (tag === "SKILL") {
    const system = text(nth(messages, 0));
    if (/旧机器记录|其他同事|ledger\.md|<ledger>/.test(system))
      return fauxAssistantMessage(fauxText("泄露了无关的机器或 Bot 信息"));
    if (!system.includes("references/deliver.md") || system.includes("## 交付文件（deliver）"))
      return fauxAssistantMessage(fauxText("内置技能或参考文件注入错误"));
    if (step === 0) return call("skill", { action: "reference", path: "references/deliver.md" });
    return fauxAssistantMessage(fauxText(text(nth(results, 0)).split("\n")[0]!));
  }
  if (tag === "A") {
    if (step === 0) return call("write", { path: file, content: "hello" });
    if (step === 1) return call("edit", { path: file, oldText: "hello", newText: "world" });
    if (step === 2) return call("read", { path: file });
    return fauxAssistantMessage(fauxText(`内容：${text(nth(results, 2))}`));
  }
  if (tag === "B") {
    if (step === 0) return call("bash", { command: "echo done-b; exec sleep 1" });
    const steer = rest.find((m) => m.role === "user");
    return fauxAssistantMessage(fauxText(steer ? `收到插话：${text(steer)}` : "没有插话"));
  }
  if (tag === "C") return call("bash", { command: "exec sleep 30" });
  if (tag === "M") {
    const path = join(home, "bots", "bot-m", "memory.md");
    if (step === 0) return call("write", { path, content: "老板喜欢简短的回复" });
    return fauxAssistantMessage(fauxText("记下了"));
  }
  if (tag === "R") {
    if (step === 0)
      return call("routine", {
        action: "create",
        name: "每日巡检",
        instruction: "查磁盘和昨晚的备份",
        cron: "0 9 * * 1-5",
      });
    return fauxAssistantMessage(fauxText(`建好了。${text(nth(results, 0))}`));
  }
  if (tag === "R2") {
    if (step === 0) return call("routine", { action: "delete", id: "r1" });
    return fauxAssistantMessage(fauxText(`删了。${text(nth(results, 0))}`));
  }
  if (tag === "M2") {
    const system = text(nth(messages, 0));
    return fauxAssistantMessage(
      fauxText(system.includes("老板喜欢简短的回复") ? "记得" : "不记得"),
    );
  }
  const tasks = messages.filter((m) => m.role === "user" && /^\[\w+\]/.test(text(m)));
  return fauxAssistantMessage(fauxText(`看到 ${tasks.length} 条任务`));
}

before(async () => {
  const models = await createModels(join(home, "pi"));
  const faux = fauxProvider({ provider: "faux", models: [{ id: "m", contextWindow: 100_000 }] });
  models.registerNativeProvider(faux.provider);
  faux.setResponses(Array.from({ length: 50 }, () => (context) => respond(context.messages)));
  model = findJobModel(models, "faux/m")!;

  const app = new Hono();
  const stream = streamHandler(models, hub.authorize);
  app.post("/api/stream", (c) => stream(c.req.raw));
  const server = serve({ fetch: app.fetch, port: 0 });
  await new Promise((r) => server.once("listening", r));
  server.on("upgrade", (req, socket, head) =>
    wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws)),
  );
  const { port } = server.address() as AddressInfo;
  close = () => server.close();

  const cli = fileURLToPath(new URL("../../../cli/src/cli.ts", import.meta.url));
  const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`, "--key", "k"];
  runner = spawn(process.execPath, args, {
    env: { ...process.env, MINIBOT_HOME: home },
    stdio: "inherit",
  });
  await until(() => hub.machines().length === 1);
});

after(() => {
  runner?.kill();
  close?.();
});

async function until(check: () => boolean, ms = 10_000) {
  const end = Date.now() + ms;
  while (!check()) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

function start(botId: string, prompt: string, sessionId = "t1", botMemory = "") {
  const machineId = nth(hub.machines(), 0).machineId;
  const bot = { id: botId, name: botId, prompt: "" };
  return hub.startJob({
    machineId,
    sessionId,
    bot,
    model,
    teamMemory: "",
    botMemory,
    skills: [],
    mcpTools: [],
    attachments: [],
    prompt,
  })!;
}

const state = (id: string) => hub.job(id) ?? ended.get(id);
const finished = (id: string) => () => ended.has(id);
const lastText = (id: string) => state(id)?.parts.findLast((p) => p.kind === "text");

test("两个 Bot 并发执行，插话和停止生效", { skip: skipWorkspaceFiles }, async () => {
  const a = start("bot-a", "[A] 写文件");
  const b = start("bot-b", "[B] 跑命令");
  const c = start("bot-c", "[C] 跑很久");

  await until(() => state(b)!.parts.some((p) => p.kind === "tool"));
  assert.ok(hub.steer(b, "顺便看看内存"));
  await until(() => state(c)!.parts.some((p) => p.kind === "tool"));
  assert.ok(hub.stop(c));

  await until(() => [a, b, c].every((id) => finished(id)()));
  assert.equal(state(a)?.status, "succeeded", state(a)?.error);
  assert.deepEqual(lastText(a), { kind: "text", text: "内容：world" });
  assert.equal(readFileSync(file, "utf8"), "world");
  assert.equal(state(b)?.status, "succeeded", state(b)?.error);
  assert.deepEqual(lastText(b), { kind: "text", text: "收到插话：顺便看看内存" });
  const bash = state(b)?.parts.find((p) => p.kind === "tool");
  assert.ok(bash?.kind === "tool" && bash.state === "ok" && bash.output?.includes("done-b"));
  assert.equal(bash.target, "echo done-b; exec sleep 1");
  assert.equal(state(c)?.status, "cancelled");

  const sessions = join(home, "bots", "bot-a", "sessions");
  const calls = readdirSync(sessions)
    .flatMap((name) => readFileSync(join(sessions, name), "utf8").trim().split("\n"))
    .flatMap((line) => JSON.parse(line).message?.content ?? [])
    .filter((block: { type?: string }) => block.type === "toolCall")
    .map((block: { name: string }) => block.name);
  assert.deepEqual(calls, ["write", "edit", "read"]);
});

test("同一会话的下一个任务带着之前的上下文", async () => {
  const first = start("bot-context", "[A2] 第一条消息");
  await until(finished(first));
  const id = start("bot-context", "[A2] 还记得吗");
  await until(finished(id));
  assert.equal(state(id)?.status, "succeeded", state(id)?.error);
  assert.deepEqual(lastText(id), { kind: "text", text: "看到 2 条任务" });

  const other = start("bot-context", "[A2] 新会话", "t2");
  await until(finished(other));
  assert.deepEqual(lastText(other), { kind: "text", text: "看到 1 条任务" });
});

test(
  "Bot 写的记忆在任务结束时上报，下一个任务的提示词里带着它",
  { skip: skipWorkspaceFiles },
  async () => {
    const id = start("bot-m", "[M] 记一下");
    await until(finished(id));
    assert.equal(state(id)?.status, "succeeded", state(id)?.error);
    assert.deepEqual(memories, [["bot-m", "老板喜欢简短的回复"]]);

    // 下一个任务带着 server 存下的主本，没改就不再报回。
    const next = start("bot-m", "[M2] 还记得吗", "t9", "老板喜欢简短的回复");
    await until(finished(next));
    assert.deepEqual(lastText(next), { kind: "text", text: "记得" });
    assert.equal(memories.length, 1);

    // 主本在 server（D1）：这台机器上从没写过记忆的 Bot（刚换过来），下发的记忆写成本地文件，系统提示词里带着它。
    const moved = start("bot-n", "[M2] 还记得吗", "t10", "老板喜欢简短的回复");
    await until(finished(moved));
    assert.deepEqual(lastText(moved), { kind: "text", text: "记得" });
    const written = join(home, "bots", "bot-n", "memory.md");
    assert.equal(readFileSync(written, "utf8"), "老板喜欢简短的回复");
    assert.equal(memories.length, 1);
  },
);

test("Bot 调用 routine：server 的处理函数收到参数，Bot 看到它返回的内容", async () => {
  const id = start("bot-r", "[R] 以后每个工作日 9 点巡检", "t-routine");
  await until(finished(id));
  assert.equal(state(id)?.status, "succeeded", state(id)?.error);
  assert.deepEqual(routineCalls, [
    [
      {
        jobId: id,
        machineId: nth(hub.machines(), 0).machineId,
        botId: "bot-r",
        sessionId: "t-routine",
      },
      {
        action: "create",
        name: "每日巡检",
        instruction: "查磁盘和昨晚的备份",
        schedule: { cron: "0 9 * * 1-5" },
        webhook: false,
      },
    ],
  ]);
  assert.deepEqual(lastText(id), { kind: "text", text: "建好了。已创建 r1，下次触发：明天 09:00" });
  const tool = state(id)?.parts.find((p) => p.kind === "tool");
  assert.ok(tool?.kind === "tool" && tool.tool === "routine" && tool.state === "ok");
  assert.equal(tool.target, "每日巡检");

  const dir = join(home, "bots", "bot-r");
  const session = readFileSync(join(dir, "sessions", "t-routine.jsonl"), "utf8");
  assert.match(session, /"name":"routine"/);
  assert.match(session, /已创建 r1/);
});

test("routine 执行到一半时断线：runner 重连后重发，server 不执行第二遍，Bot 照常拿到结果", async () => {
  const id = start("bot-r", "[R2] 不用巡检了", "t-routine-2");
  await until(finished(id));
  assert.equal(state(id)?.status, "succeeded", state(id)?.error);
  assert.deepEqual(lastText(id), { kind: "text", text: "删了。已删除 r1" });
  assert.deepEqual(
    routineCalls.filter(([source]) => source.jobId === id).map(([, args]) => args),
    [{ action: "delete", id: "r1" }],
  );
});

test("首轮请求只带内置技能正文，模型调用 skill 后能拿到交付说明", async () => {
  const ledger = join(home, "ledger.md");
  assert.ok(!existsSync(ledger));
  writeFileSync(ledger, "旧机器记录");
  // 同机旧目录即使有损坏的名称文件，也不应影响另一个 Bot 的任务。
  for (const [name, content] of [
    ["older", '{"name":"其他同事"}'],
    ["malformed", "{"],
  ] as const) {
    const dir = join(home, "bots", name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "bot.json"), content);
  }
  const id = start("bot-skill", "[SKILL] 交付说明");
  await until(finished(id));
  assert.equal(state(id)?.status, "succeeded", state(id)?.error);
  assert.equal(readFileSync(ledger, "utf8"), "旧机器记录");
  assert.ok(!existsSync(join(home, "bots", "bot-skill", "bot.json")));
  const read = state(id)?.parts.find((p) => p.kind === "tool");
  assert.equal(read?.target, "reference references/deliver.md");
  assert.deepEqual(lastText(id), { kind: "text", text: "## 交付文件（deliver）" });
});
