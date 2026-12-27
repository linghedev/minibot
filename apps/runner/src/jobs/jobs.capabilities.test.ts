/** 经任务入口验证能力实例的复用、隔离和回收。模型和浏览器用进程内替身。 */
import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, test, type TestContext } from "node:test";
import type { CallTool, Done, Job } from "@minibot/protocol";
import type { Browser } from "#capabilities/browser/index.ts";
import type { JobsOptions } from "./jobs.ts";

const home = await mkdtemp(join(tmpdir(), "minibot-job-capabilities-"));
process.env.MINIBOT_HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "pi");
after(() => rm(home, { recursive: true, force: true }));
const { createJobs } = await import("./jobs.ts");
const { openRecovery } = await import("./recovery.ts");

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function job(jobId: string, botId: string): Job {
  return {
    type: "job",
    jobId,
    token: jobId,
    sessionId: "chat",
    bot: { id: botId, name: "Bot", prompt: "" },
    model: { provider: "faux", id: "m", api: "faux", contextWindow: 100_000 },
    botMemory: "",
    teamMemory: "",
    skills: [],
    mcpTools: [],
    attachments: [],
    prompt: "核对本次任务",
  };
}

function runner(options: Partial<Omit<JobsOptions, "send">>) {
  const results = new Map<string, (done: Done) => void>();
  const jobs = createJobs({
    serverUrl: "http://127.0.0.1:1",
    machineName: "测试工作环境",
    call: async () => assert.fail("不应调用 server 工具"),
    ...options,
    send(message) {
      if (message.type === "done") results.get(message.jobId)?.(message);
    },
  });
  return {
    jobs,
    start(input: Job) {
      const { promise, resolve } = deferred<Done>();
      results.set(input.jobId, resolve);
      jobs.start(input);
      return promise;
    },
  };
}

async function model(t: TestContext, replies: ({ name: string; args: object } | undefined)[]) {
  const requests: string[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8").on("data", (chunk) => (body += chunk));
    req.on("end", () => {
      requests.push(body);
      const reply = replies.shift();
      const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
      const events = reply
        ? [
            {
              type: "toolcall_start",
              contentIndex: 0,
              id: `c${requests.length}`,
              toolName: reply.name,
            },
            { type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(reply.args) },
            { type: "toolcall_end", contentIndex: 0 },
            { type: "done", reason: "toolUse", usage },
          ]
        : [
            { type: "text_start", contentIndex: 0 },
            { type: "text_delta", contentIndex: 0, delta: "已核对" },
            { type: "text_end", contentIndex: 0 },
            { type: "done", reason: "stop", usage },
          ];
      res.writeHead(200, { "content-type": "text/event-stream" });
      for (const event of [{ type: "start" }, ...events])
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      res.end();
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  return { requests, serverUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}` };
}

const snapshot = { name: "browser", args: { op: "snapshot" } };

test(
  "同一个 Bot 会话分开登录，工具刷新和重连复用当前任务的浏览器",
  { timeout: 15000 },
  async (t) => {
    const refreshing = deferred<void>();
    const refresh = deferred<void>();
    t.after(() => refresh.resolve());
    const { requests, serverUrl } = await model(t, [
      { name: "browser", args: { op: "input", ref: "aaaaaaaaaaaaaaaa-1", text: "测试登录" } },
      { name: "mcp", args: { action: "enable", name: "docs" } },
      snapshot,
      undefined,
      snapshot,
    ]);
    const scopes: { botId: string; sessionId: string }[] = [];
    const snapshots: string[] = [];
    const releases: number[] = [];
    const { jobs, start } = runner({
      serverUrl,
      async call() {
        refreshing.resolve();
        await refresh.promise;
        return {
          content: "连接已启用",
          mcpTools: [
            {
              name: "mcp__docs__find",
              connection: "docs",
              connectionId: "docs",
              tool: "find",
              description: "",
              parameters: { type: "object", properties: {} },
            },
          ],
        };
      },
      createCapabilities(scope) {
        const id = scopes.push(scope);
        let login = "未登录";
        return {
          browser: {
            async execute(args) {
              if (args.op === "input") login = args.text;
              if (args.op === "snapshot") snapshots.push(login);
              return { text: login };
            },
            async close() {
              releases.push(id);
            },
          },
        };
      },
    });
    const first = job("one", "same-bot");
    const firstDone = start(first);
    await refreshing.promise;
    jobs.start(first);
    jobs.welcome({ type: "welcome", acked: {} }, []);
    const secondResult = await start(job("two", first.bot.id));
    assert.equal(secondResult.status, "succeeded");
    assert.deepEqual(snapshots, ["未登录"]);
    assert.deepEqual(releases, [2]);
    refresh.resolve();
    const firstResult = await firstDone;
    assert.equal(firstResult.status, "succeeded");
    const replay = jobs.welcome({ type: "welcome", acked: {} }, []);
    assert.deepEqual(
      replay.filter((message) => message.type === "done"),
      [firstResult, secondResult],
    );
    await jobs.stop();
    assert.deepEqual(scopes, [
      { botId: first.bot.id, sessionId: first.sessionId },
      { botId: first.bot.id, sessionId: first.sessionId },
    ]);
    assert.deepEqual(snapshots, ["未登录", "测试登录"]);
    assert.deepEqual(releases, [2, 1]);
    assert.equal(requests[0]!.match(/"name":"browser"/g)?.length, 1);
    assert.doesNotMatch(requests[2]!, /测试登录/);
    assert.match(requests[4]!, /"name":"mcp__docs__find"/);
  },
);

test("能力初始化抛错时任务仍可问答，模型看不到未启用的工具", { timeout: 5000 }, async (t) => {
  const { requests, serverUrl } = await model(t, []);
  const diagnostics: string[] = [];
  t.mock.method(console, "error", (message: string) => diagnostics.push(message));
  const { start } = runner({
    serverUrl,
    createCapabilities() {
      throw new Error("隐私路径");
    },
  });
  assert.equal((await start(job("chat-only", "chat-only-bot"))).status, "succeeded");
  assert.doesNotMatch(requests[0]!, /"name":"(?:office|browser|computer)"/);
  assert.deepEqual(diagnostics, ["runner: 无法初始化本次任务的本地能力。"]);
});

test("取消准备中的任务时只关闭一次，结束消息不等浏览器释放", { timeout: 5000 }, async (t) => {
  const finishClose = deferred<void>();
  t.after(() => finishClose.resolve());
  const diagnostics: string[] = [];
  t.mock.method(console, "error", (message: string) => diagnostics.push(message));
  let released = 0;
  const { jobs, start } = runner({
    createCapabilities: () => ({
      browser: {
        execute: async () => assert.fail("已取消的任务不应调用工具"),
        async close() {
          released++;
          await finishClose.promise;
          throw new Error("隐私路径");
        },
      },
    }),
  });
  const input = job("cancel", "cancel-bot");
  const done = start(input);
  jobs.abort({ type: "abort", jobId: input.jobId });
  jobs.abort({ type: "abort", jobId: input.jobId });
  assert.equal((await done).status, "cancelled");
  await jobs.ack({ type: "ack", jobId: input.jobId });
  let stopped = false;
  const shutdown = jobs.stop().then(() => (stopped = true));
  await new Promise<void>((resolve) => setImmediate(resolve));
  assert.equal(stopped, false);
  assert.equal(released, 1);
  finishClose.resolve();
  await shutdown;
  assert.deepEqual(diagnostics, ["runner: 无法关闭本次任务的浏览器能力。"]);
});

test("停止任务会取消等待中的电脑操作请求", { timeout: 15000 }, async (t) => {
  const deviceId = "5db3191c-85ef-4d1f-bdfa-ba5ea894fe3a";
  const operation = { appId: "com.apple.TextEdit", window: "日报", step: { kind: "observe" } };
  const { requests, serverUrl } = await model(t, [
    { name: "computer", args: { action: "request", deviceId, ...operation } },
  ]);
  const chat = job("device-approval", "device-bot");
  const input: Job = {
    ...chat,
    model: { ...chat.model, input: ["text", "image"] },
    devices: true,
    computer: true,
  };
  const waiting = deferred<{
    jobId: string;
    tool: CallTool;
    args: unknown;
    signal?: AbortSignal | undefined;
  }>();
  const { jobs, start } = runner({
    serverUrl,
    call: (jobId, tool, args, signal) =>
      new Promise<never>((_resolve, reject) => {
        signal?.addEventListener("abort", () => reject(signal.reason), { once: true });
        waiting.resolve({ jobId, tool, args, signal });
      }),
  });
  t.after(() => jobs.stop());
  const done = start(input);
  const call = await Promise.race([
    waiting.promise,
    done.then(() => assert.fail("任务未请求设备就结束了")),
  ]);
  jobs.abort({ type: "abort", jobId: input.jobId });
  assert.equal(call.jobId, input.jobId);
  assert.equal(call.tool, "device");
  assert.deepEqual(call.args, {
    toolCallId: "c1",
    action: "request",
    deviceId,
    operation: { action: "computer", ...operation },
  });
  assert.equal(call.signal?.aborted, true);
  assert.equal((await done).status, "cancelled");
  assert.equal(requests[0]!.match(/"name":"computer"/g)?.length, 1);
});

test("开始任务后准备失败也会回收能力并报告 done", { timeout: 5000 }, async () => {
  const bots = join(home, "bots");
  await mkdir(bots, { recursive: true });
  await writeFile(join(bots, "bad-workspace"), "");
  let released = 0;
  const { start, jobs } = runner({
    createCapabilities: () => ({
      browser: {
        execute: async () => assert.fail("准备未完成时不应调用工具"),
        async close() {
          released++;
        },
      },
    }),
  });
  assert.equal((await start(job("cannot-prepare", "bad-workspace"))).status, "failed");
  await jobs.stop();
  assert.equal(released, 1);
});

test("恢复的任务创建新能力，停机关闭执行中的浏览器", { timeout: 15000 }, async (t) => {
  const { serverUrl } = await model(t, [snapshot]);
  const input = job("resume", "resumed-bot");
  const ended = job("already-done", input.bot.id);
  const savedDone: Done = { type: "done", jobId: ended.jobId, seq: 1, status: "succeeded" };
  const recoveryDir = join(home, "recover");
  const original = openRecovery(recoveryDir, serverUrl, "machine");
  original.create(input);
  original.create(ended).append(savedDone, undefined);
  const running = deferred<void>();
  const result = deferred<{ text: string }>();
  let released = 0;
  const browser: Browser = {
    async execute(args) {
      assert.equal(args.op, "snapshot");
      running.resolve();
      return result.promise;
    },
    async close() {
      released++;
      result.resolve({ text: "未登录" });
    },
  };
  const recovery = openRecovery(recoveryDir, serverUrl, "machine");
  const scopes: unknown[] = [];
  const { jobs, start } = runner({
    serverUrl,
    recovery,
    createCapabilities(scope) {
      scopes.push(scope);
      return { browser };
    },
  });
  jobs.start(input);
  assert.deepEqual(scopes, []);
  const offers = jobs.recovering();
  assert.equal(offers.length, 2);
  jobs.welcome(
    { type: "welcome", acked: {}, recovery: { resume: [input.jobId, ended.jobId], late: [] } },
    offers,
  );
  assert.deepEqual(await start(ended), savedDone);
  assert.deepEqual(scopes, []);
  await jobs.ack({ type: "ack", jobId: ended.jobId });
  const done = start(input);
  await running.promise;
  await jobs.stop();
  assert.equal(released, 1);
  assert.equal((await done).status, "failed");
  assert.deepEqual(scopes, [{ botId: input.bot.id, sessionId: input.sessionId }]);
});
