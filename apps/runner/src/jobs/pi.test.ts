import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import { WEB_TOOL_PATH, type JobEvent, type JobModel, type ContextSample } from "@minibot/protocol";
import { jobTools, changedTools, type FeatureContext } from "#features/features.ts";
import { SUMMARY_PROMPT } from "#skills/builtin.ts";
import type { ToolDef } from "#tools/shared.ts";
import { resultStore } from "#tools/results.ts";
import { startAgent } from "./pi.ts";
import type { Msg, Session } from "./sessions.ts";

type Sent = {
  model: JobModel;
  options: Record<string, unknown>;
  context: { messages: (Msg & { content: unknown; toolsAdded?: { name: string }[] })[] };
};

// 假的 `/api/stream`：记下每次请求，回一段固定的文字；压缩上下文的请求在 `failSummary` 打开时回错误。
const requests: Sent[] = [];
let failSummary = false;
let cutSummary = false;
let cutAnswers = 0;
let cutTool = false;
// 每次主任务请求取出一个工具调用或故障，取完之后回复文字。
type ModelCall = { name: string; args: object };
const calls: (ModelCall | ModelCall[] | { error: string } | "断流")[] = [];
const lookCall = { name: "look", args: {} };
function isSummary(sent: Sent) {
  const first = sent.context.messages[0];
  return first?.role === "system" && first.content === SUMMARY_PROMPT;
}
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    const sent = JSON.parse(body) as Sent;
    requests.push(sent);
    if (failSummary && isSummary(sent)) {
      res.writeHead(500, { "content-type": "application/json" });
      return res.end(JSON.stringify({ error: "上游出错" }));
    }
    const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
    res.writeHead(200, { "content-type": "text/event-stream" });
    const call = isSummary(sent) ? undefined : calls.shift();
    if (call === "断流") {
      for (const event of [
        { type: "start" },
        { type: "text_start", contentIndex: 0 },
        { type: "text_delta", contentIndex: 0, delta: "半截回复" },
      ])
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      return res.end();
    }
    if (call && "error" in call) {
      const error = { type: "error", reason: "error", errorMessage: call.error, usage };
      return res.end(`data: ${JSON.stringify(error)}\n\n`);
    }
    if (call) {
      const send = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
      send({ type: "start" });
      const batch = Array.isArray(call) ? call : [call];
      for (const [contentIndex, tool] of batch.entries()) {
        const id = `c${requests.length}-${contentIndex}`;
        send({ type: "toolcall_start", contentIndex, id, toolName: tool.name });
        send({ type: "toolcall_delta", contentIndex, delta: JSON.stringify(tool.args) });
        send({ type: "toolcall_end", contentIndex });
      }
      send({ type: "done", reason: cutTool ? "length" : "toolUse", usage });
      return res.end();
    }
    const partial = isSummary(sent) ? cutSummary : cutAnswers > 0;
    if (!isSummary(sent) && partial) cutAnswers--;
    for (const event of [
      { type: "start" },
      { type: "text_start", contentIndex: 0 },
      { type: "text_delta", contentIndex: 0, delta: partial ? "还差" : "好" },
      { type: "text_end", contentIndex: 0 },
      { type: "done", reason: partial ? "length" : "stop", usage },
    ])
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

// 压缩时交给会话的摘要全文。
const summaries: string[] = [];

function session(messages: Msg[] = [], summary?: Msg): Session {
  return {
    messages,
    extensions: [],
    appendExtension: async () => {},
    ...(summary && { summary }),
    append: async () => {},
    compact: async (text) => {
      summaries.push(text);
      return user(text);
    },
  };
}

const user = (content: string) => ({ role: "user", content, timestamp: 0 }) as Msg;

const model = (contextWindow: number): JobModel => ({
  provider: "faux",
  id: "m",
  api: "faux",
  contextWindow,
  reasoning: true,
});

async function run(
  options: { thinking?: "high"; contextWindow?: number; session?: Session; prompt?: string } = {},
) {
  requests.length = 0;
  summaries.length = 0;
  const agent = startAgent({
    serverUrl,
    token: "t",
    model: model(options.contextWindow ?? 100_000),
    ...(options.thinking && { thinking: options.thinking }),
    systemPrompt: "",
    session: options.session ?? session(),
    tools: [],
    prompt: options.prompt ?? "hi",
    onEvent: () => {},
  });
  return { result: await agent.done, sent: [...requests] };
}

const text = (sent: Sent | undefined) => JSON.stringify(sent?.context.messages);

const declared = (request: Sent) =>
  request.context.messages.flatMap((message) => message.toolsAdded?.map((tool) => tool.name) ?? []);

function mockTool(name: string, execute: ToolDef["execute"], policy?: ToolDef["policy"]): ToolDef {
  return {
    name,
    description: name,
    parameters: { type: "object" },
    execute,
    ...(policy && { policy }),
  };
}

const sequential = { execution: "sequential", replay: "never", visibility: "public" } as const;

test("只有本轮调用串行工具时整轮才串行，缺省工具可以一起执行", { timeout: 10000 }, async () => {
  requests.length = 0;
  const executions: string[] = [];
  let firstRuns = 0;
  let bothStarted!: () => void;
  const together = new Promise<void>((resolve) => {
    bothStarted = resolve;
  });
  calls.push(
    [
      { name: "first", args: {} },
      { name: "other", args: {} },
    ],
    [
      { name: "first", args: {} },
      { name: "ordered", args: {} },
      { name: "other", args: {} },
    ],
  );
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    session: session(),
    prompt: "执行",
    tools: [
      mockTool("first", async () => {
        executions.push("first:start");
        if (firstRuns++ === 0) await together;
        else await new Promise((resolve) => setTimeout(resolve, 20));
        executions.push("first:end");
        return "第一项结束";
      }),
      mockTool("other", async () => {
        executions.push("other:start");
        bothStarted();
        return "另一项结束";
      }),
      mockTool(
        "ordered",
        async () => {
          executions.push("ordered");
          return "串行项结束";
        },
        sequential,
      ),
    ],
    onEvent() {},
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.deepEqual(executions.slice(0, 2).toSorted(), ["first:start", "other:start"]);
  assert.deepEqual(executions.slice(2), [
    "first:end",
    "first:start",
    "first:end",
    "ordered",
    "other:start",
  ]);
});

test("取消会中止已启动的串行工具，尚未执行的调用不会启动", { timeout: 10000 }, async () => {
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  let sawAbort = false;
  let later = false;
  calls.push([
    { name: "ordered", args: {} },
    { name: "not_started", args: {} },
  ]);
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    session: session(),
    prompt: "执行",
    tools: [
      mockTool(
        "ordered",
        async (_args, signal) => {
          assert.ok(signal);
          entered();
          await new Promise<void>((_resolve, reject) =>
            signal.addEventListener(
              "abort",
              () => {
                sawAbort = true;
                reject(signal.reason);
              },
              { once: true },
            ),
          );
          return "已结束";
        },
        sequential,
      ),
      mockTool("not_started", async () => {
        later = true;
        return "不应执行";
      }),
    ],
    onEvent() {},
  });
  await started;
  task.abort();
  assert.deepEqual(await task.done, { status: "cancelled" });
  assert.equal(sawAbort, true);
  assert.equal(later, false);
});

test("工作记录只含公开内容和 Office 动作，同一任务仍能读取私有文本和截图", async () => {
  requests.length = 0;
  const events: JobEvent[] = [];
  const saved: Msg[] = [];
  const privateToolText = "私有工具原始输出";
  const screenshot = "c2NyZWVuc2hvdC1wcml2YXRl";
  calls.push([
    { name: "office", args: { op: "edit", path: "成员共享工资.xlsx", changes: ["私密办公参数"] } },
    { name: "browser", args: { url: "https://private.invalid/team" } },
    { name: "computer", args: { text: "私密桌面参数" } },
    { name: "read", args: { path: "public.txt" } },
  ]);
  const output = async () => ({
    text: privateToolText,
    images: [{ mime: "image/png", data: screenshot }],
  });
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    prompt: "执行",
    session: {
      ...session(),
      append: async (m) => {
        saved.push(m);
      },
    },
    tools: [
      mockTool("office", output),
      mockTool("browser", output),
      mockTool("computer", output),
      mockTool("read", async () => "公开输出"),
    ],
    onEvent: (event) => events.push(event),
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.deepEqual(
    events.filter((event) => event.kind === "tool_start"),
    [
      { kind: "tool_start", id: "c1-0", name: "office", args: { op: "edit" } },
      { kind: "tool_start", id: "c1-1", name: "browser" },
      { kind: "tool_start", id: "c1-2", name: "computer" },
      { kind: "tool_start", id: "c1-3", name: "read", args: { path: "public.txt" } },
    ],
  );
  assert.deepEqual(
    events
      .filter((event) => event.kind === "tool_end")
      .map((event) => event.output)
      .toSorted(),
    ["", "", "", "公开输出"],
  );
  assert.match(text(requests.at(-1)), /私有工具原始输出/);
  assert.match(text(requests.at(-1)), /c2NyZWVuc2hvdC1wcml2YXRl/);
  assert.doesNotMatch(
    JSON.stringify([events, saved]),
    /私密|工资|private\.invalid|私有工具原始输出|c2NyZWVuc2hvdC1wcml2YXRl/,
  );

  const previous = session(saved);
  const next = await run({ session: previous });
  assert.deepEqual(next.result, { status: "succeeded" });
  assert.doesNotMatch(
    text(next.sent.at(-1)),
    /私密|工资|private\.invalid|私有工具原始输出|c2NyZWVuc2hvdC1wcml2YXRl/,
  );
});

test("私有结果触发压缩时，摘要模型只收到步骤占位和配对信息", async () => {
  requests.length = 0;
  summaries.length = 0;
  calls.push({ name: "browser", args: { url: "https://example.invalid/private" } });
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(1000),
    systemPrompt: "",
    session: session(),
    prompt: "检查网页",
    tools: [mockTool("browser", async () => "私有网页正文".repeat(800))],
    onEvent() {},
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  const summary = requests.find(isSummary);
  assert.ok(summary);
  assert.match(text(summary), /\[调用 browser\]|工具步骤已结束/);
  assert.doesNotMatch(text(summary), /私有网页正文|example\.invalid/);
});

const computerOutput = {
  text: "私有帧编号和窗口结果",
  images: [{ mime: "image/png", data: "c2NyZWVuLW9uY2U=" }],
};
const computerPrivate = /私有帧编号和窗口结果|c2NyZWVuLW9uY2U=/;
const computerCall = { name: "computer", args: { action: "screenshot" } };

for (const retry of [false, true]) {
  test(`电脑截图只随下一次模型请求发送${retry ? "，断流重试时不再发送" : ""}`, async () => {
    requests.length = 0;
    const events: JobEvent[] = [];
    const saved: Msg[] = [];
    calls.push(computerCall, retry ? "断流" : lookCall);
    const task = startAgent({
      serverUrl,
      token: "t",
      model: model(100_000),
      systemPrompt: "",
      prompt: "操作电脑",
      session: {
        ...session(),
        append: async (m) => {
          saved.push(m);
        },
      },
      tools: [
        mockTool("computer", async () => computerOutput),
        mockTool("look", async () => "核对"),
      ],
      onEvent: (event) => events.push(event),
    });
    assert.deepEqual(await task.done, { status: "succeeded" });
    assert.equal(requests.length, 3);
    const first = requests[1]?.context.messages.find((m) => m.role === "toolResult");
    assert.ok(first);
    assert.match(
      JSON.stringify(first),
      /"toolCallId":"c1-0","toolName":"computer"|"toolName":"computer","toolCallId":"c1-0"/,
    );
    assert.match(JSON.stringify(first), /c2NyZWVuLW9uY2U=/);
    assert.doesNotMatch(JSON.stringify(first), /privateOutputId/);
    assert.doesNotMatch(text(requests[2]), computerPrivate);
    assert.match(text(requests[2]), /获取新的结果需要重新请求授权/);
    assert.doesNotMatch(JSON.stringify([saved, events]), computerPrivate);
  });
}

test("同轮的下一步电脑操作会替换上一张截图，只交付当前帧", async () => {
  requests.length = 0;
  calls.push([
    { name: "computer", args: { step: "first" } },
    { name: "computer", args: { step: "second" } },
  ]);
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    prompt: "操作电脑",
    session: session(),
    tools: [
      mockTool("computer", async (args) =>
        args.step === "first"
          ? { text: "上一帧", images: [{ mime: "image/jpeg", data: "cHJldmlvdXMtZnJhbWU=" }] }
          : computerOutput,
      ),
    ],
    onEvent() {},
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.match(text(requests.at(-1)), /c2NyZWVuLW9uY2U=/);
  assert.doesNotMatch(text(requests.at(-1)), /上一帧|cHJldmlvdXMtZnJhbWU=/);
});

test("插话会作废已经开始下载但尚未返回的电脑截图", async () => {
  requests.length = 0;
  let entered!: () => void;
  let release!: () => void;
  const downloading = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const waitForDownload = new Promise<void>((resolve) => {
    release = resolve;
  });
  calls.push(computerCall);
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    prompt: "操作电脑",
    session: session(),
    tools: [
      mockTool("computer", async () => {
        entered();
        await waitForDownload;
        return computerOutput;
      }),
    ],
    onEvent() {},
  });
  await downloading;
  await task.steer("另一位成员插话");
  release();
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.doesNotMatch(JSON.stringify(requests), computerPrivate);
  assert.match(text(requests.at(-1)), /另一位成员插话/);
});

test("准备插话附件前便能作废已下载、未发送的电脑截图", async () => {
  requests.length = 0;
  calls.push(computerCall);
  let invalidated = false;
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    prompt: "操作电脑",
    session: session(),
    tools: [mockTool("computer", async () => computerOutput)],
    onEvent(event) {
      if (event.kind !== "tool_end") return;
      task.invalidatePrivateOutput();
      invalidated = true;
    },
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.equal(invalidated, true);
  assert.doesNotMatch(JSON.stringify(requests), computerPrivate);
});

test("工具执行后回复断流，Pi 只重试模型请求，撤回半截回复且不写入下次任务的历史", async () => {
  requests.length = 0;
  calls.push(lookCall, "断流");
  const messages: Msg[] = [];
  const events: JobEvent[] = [];
  let executions = 0;
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    session: { ...session(), append: async (message) => void messages.push(message) },
    tools: [
      {
        name: "look",
        description: "查询",
        parameters: { type: "object", properties: {} },
        execute: async () => {
          executions++;
          return "查询结果";
        },
      },
    ],
    prompt: "查一下",
    onEvent: (event) => events.push(event),
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.equal(executions, 1);
  assert.equal(requests.length, 3);
  assert.match(text(requests[2]), /查询结果/);
  assert.doesNotMatch(text(requests[2]), /半截回复/);
  assert.doesNotMatch(JSON.stringify(messages), /半截回复/);
  assert.deepEqual(
    messages.map((m) => m.role),
    ["user", "assistant", "toolResult", "assistant"],
  );
  const withdrawal = events.find((e) => e.kind === "text" && e.text === "");
  assert.ok(withdrawal?.kind === "text" && withdrawal.retryAt && withdrawal.retryAt <= Date.now());
  assert.deepEqual(
    events.filter((e) => e.kind === "delta" || e.kind === "text"),
    [
      { kind: "delta", text: "半截回复" },
      { kind: "text", text: "", retryAt: withdrawal.retryAt },
      { kind: "delta", text: "好" },
      { kind: "text", text: "好" },
    ],
  );
});

test("同样是 429，额度耗尽时直接报告失败", async () => {
  const error = "429 insufficient_quota";
  calls.push({ error });
  const { result, sent } = await run();
  assert.deepEqual(result, { status: "failed", error });
  assert.equal(sent.length, 1);
});

test("会话准备期间收到的插话也按 Pi 技能展开，保留任务原文和插话参数", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "minibot-steer-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const folder = join(root, "notes");
  await mkdir(folder);
  const file = join(folder, "SKILL.md");
  await writeFile(file, "---\nname: notes\ndescription: 笔记\n---\n按主题整理会议决定");
  requests.length = 0;
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    session: session(),
    tools: [],
    prompt: "整理会议纪要",
    onEvent: () => {},
  });
  await task.steer("【插话】 /notes 只看本周", [], { name: "notes", file });
  assert.deepEqual(await task.done, { status: "succeeded" });
  const sent = text(requests.at(-1));
  assert.match(sent, /整理会议纪要/);
  assert.match(sent, /按主题整理会议决定/);
  assert.match(sent, /只看本周/);
});

test("联网扩展和任务工具一起交给 server，更新连接时保留联网工具", async () => {
  requests.length = 0;
  calls.push(lookCall);
  let changed = false;
  const look = {
    name: "look",
    description: "添加连接",
    parameters: { type: "object", properties: {} },
    execute: async () => {
      changed = true;
      return "已添加";
    },
  };
  const upstream = { ...model(100_000), provider: "opencode-go" };
  const task = startAgent({
    serverUrl,
    token: "t",
    model: upstream,
    systemPrompt: "测试任务",
    session: session([user("上次的记录")]),
    tools: [look],
    nextTools: () => (changed ? [look, { ...look, name: "mcp__docs__find" }] : undefined),
    prompt: "使用连接",
    onEvent: () => {},
  });
  assert.deepEqual(await task.done, { status: "succeeded" });
  assert.equal(requests.length, 2);
  assert.deepEqual(requests[0]?.model, upstream);
  assert.match(text(requests[0]), /上次的记录/);
  assert.equal(requests[0]?.context.messages[0]?.content, "测试任务");
  const names = ["look", "web_search", "source_check", "fetch_content", "get_search_content"];
  assert.deepEqual(declared(requests[0]!).toSorted(), names.toSorted());
  assert.deepEqual(declared(requests[1]!).toSorted(), [...names, "mcp__docs__find"].toSorted());
});

test("按编号取回本会话的搜索结果，模型主动读取前不发送缓存，其他编号会被拦截", async () => {
  const previous = session();
  previous.extensions.push({
    customType: "web-search-results",
    data: {
      id: "r1",
      type: "search",
      timestamp: Date.now(),
      queries: [{ query: "气温", answer: "午间 25 度", results: [], error: null }],
    },
  });
  calls.push(
    { name: "get_search_content", args: { responseId: "r1", queryIndex: 0 } },
    { name: "get_search_content", args: { responseId: "r2" } },
  );
  const { result, sent } = await run({ session: previous });
  assert.deepEqual(result, { status: "succeeded" });
  assert.doesNotMatch(text(sent[0]), /午间 25 度/);
  assert.match(text(sent[1]), /午间 25 度/);
  assert.match(text(sent[2]), /本次对话没有这条搜索结果/);
});

test("thinking 作为模型请求的 reasoning 发出去；不写时不带", async () => {
  const high = await run({ thinking: "high" });
  assert.equal(high.sent[0]?.options.reasoning, "high");
  const off = await run();
  assert.equal(off.sent[0]?.options.reasoning, undefined);
});

test("压缩上下文的那次请求不带 reasoning，主任务的照旧带", async () => {
  const long = "很长的一段输出".repeat(60);
  const history = [1, 2, 3].map((i) => user(`${i} ${long}`));
  const { result, sent } = await run({
    thinking: "high",
    contextWindow: 1300,
    session: session(history),
  });
  assert.equal(result.status, "succeeded");
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.options.reasoning, undefined);
  assert.equal(sent[1]!.options.reasoning, "high");
});

// 历史约 800 token，另有网页工具声明和回复预留。在不同大小的窗口中分别验证可以继续、必须停止。
const history = () => [
  user(`较早的事 ${"a".repeat(1600)}`),
  user(`近一点的事 ${"b".repeat(1500)}`),
];

test("已经有摘要时，压缩把它单独交给模型更新，不混在对话里", async () => {
  const old = user("旧摘要：答应过小王周五前换证书");
  const messages = [old, ...history()];
  const { sent } = await run({ contextWindow: 1000, session: session(messages, old) });
  const input = text(sent[0]);
  assert.match(input, /<previous-summary>\\n旧摘要：答应过小王周五前换证书\\n<\/previous-summary>/);
  assert.equal(input.split("旧摘要").length, 2);
  // 压缩之后发给模型的是新摘要和这次的消息，旧摘要不再单独出现。
  assert.doesNotMatch(text(sent[1]), /旧摘要/);
  assert.match(text(sent[1]), /hi/);
});

test("压缩失败而上下文还放得下时，不压缩，任务照常完成", async (t) => {
  t.mock.method(console, "error", () => {});
  failSummary = true;
  t.after(() => (failSummary = false));
  const { result, sent } = await run({ contextWindow: 1750, session: session(history()) });
  assert.equal(result.status, "succeeded", result.error);
  assert.ok(sent.some(isSummary));
  assert.equal(summaries.length, 0);
  assert.match(text(sent.at(-1)), /较早的事/);
});

test("压缩失败而上下文已经快满时，任务失败并写明原因", async (t) => {
  failSummary = true;
  t.after(() => (failSummary = false));
  const { result } = await run({ contextWindow: 800, session: session(history()) });
  assert.equal(result.status, "failed");
  assert.match(result.error ?? "", /压缩上下文失败/);
});

test("历史比模型的上下文还长时，交给摘要的只带放得下的部分，写明丢了几条", async () => {
  const many = Array.from({ length: 40 }, (_, i) => user(`第 ${i} 条 ${"x".repeat(400)}`));
  const { result, sent } = await run({ contextWindow: 1000, session: session(many) });
  assert.equal(result.status, "succeeded");
  assert.match(text(sent[0]), /更早的 \d+ 条放不下/);
  assert.ok(text(sent[0]).length < 4000);
});

test("一次任务里工具结果多到要压缩时，成员这次的消息原样留在摘要后面", async () => {
  const request = "把 nginx 的超时改成 75 秒，别动 gzip";
  calls.push(lookCall, lookCall, lookCall);
  const agent = startAgent({
    serverUrl,
    token: "t",
    model: model(1000),
    systemPrompt: "",
    session: session(),
    tools: [
      {
        name: "look",
        description: "",
        parameters: { type: "object", properties: {} },
        execute: async () => "y".repeat(1000),
      },
    ],
    prompt: request,
    onEvent: () => {},
  });
  requests.length = 0;
  summaries.length = 0;
  assert.equal((await agent.done).status, "succeeded");
  assert.ok(summaries.length > 0);
  for (const summary of summaries) assert.ok(summary.includes(request));
  assert.ok(text(requests.at(-1)).includes(request));
});

test("旧摘录能单独缩短时不请求摘要，保留原文编号且不改历史", async () => {
  const saved: Msg[] = [];
  const id = "local_" + "b".repeat(32);
  const excerpt = "z".repeat(14000) + "旧摘录末尾";
  calls.push(lookCall);
  const first = await startAgent({
    serverUrl,
    token: "t",
    model: model(64000),
    systemPrompt: "",
    session: {
      ...session(),
      append: async (message) => {
        saved.push(message);
      },
    },
    tools: [mockTool("look", async () => JSON.stringify({ resultId: id, excerpt }))],
    prompt: "读榜单",
    onEvent: () => {},
  }).done;
  assert.equal(first.status, "succeeded", first.error);
  assert.match(text(requests.at(-1)), /旧摘录末尾/);
  const { sent, result } = await run({
    contextWindow: 3400,
    session: session(saved),
    prompt: "再查一次",
  });
  assert.equal(result.status, "succeeded", result.error);
  assert.equal(sent.length, 1);
  assert.equal(summaries.length, 0);
  assert.match(text(sent[0]), /已省略旧摘录/);
  assert.ok(text(sent[0]).includes(id));
  assert.doesNotMatch(text(sent[0]), /旧摘录末尾/);
  assert.ok(JSON.stringify(saved).includes("旧摘录末尾"));
});

test("单次达到输出上限时只续写正文，工具和补写指令不进入下次会话", async (t) => {
  cutAnswers = 1;
  t.after(() => {
    cutAnswers = 0;
  });
  const saved: Msg[] = [];
  const { result, sent } = await run({
    session: {
      ...session(),
      append: async (m) => {
        saved.push(m);
      },
    },
  });
  assert.equal(result.status, "succeeded");
  assert.equal(sent.length, 2);
  assert.match(text(sent[1]), /还差/);
  assert.deepEqual(declared(sent[1]!), []);
  assert.equal(saved.filter((m) => m.role === "user").length, 1);
  assert.match(JSON.stringify(saved), /还差好/);
});

test("回答多次截断时有限续写，留下部分完成状态", async (t) => {
  cutAnswers = 8;
  t.after(() => {
    cutAnswers = 0;
  });
  const { result, sent } = await run();
  assert.equal(result.status, "partial");
  assert.match(result.error ?? "", /输出上限/);
  assert.ok(sent.length <= 3);
});

test("摘要输出被截断时不移动压缩位置", async (t) => {
  t.mock.method(console, "error", () => {});
  cutSummary = true;
  t.after(() => {
    cutSummary = false;
  });
  const { result, sent } = await run({ contextWindow: 1750, session: session(history()) });
  assert.equal(result.status, "succeeded", result.error);
  assert.ok(sent.some(isSummary));
  assert.equal(summaries.length, 0);
  assert.ok(sent.every((req) => !text(req).includes("还差")));
});

test("任务准备插话时即使第一次回答先结束也会处理补充要求", async () => {
  requests.length = 0;
  let release!: () => void;
  let finish!: () => void;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const complete = new Promise<void>((resolve) => {
    finish = resolve;
  });
  const events: JobEvent[] = [];
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100_000),
    systemPrompt: "",
    session: session(),
    tools: [],
    prompt: "第一条",
    pendingSteers: () => gate,
    onEvent(event) {
      events.push(event);
      if (event.kind === "text") finish();
    },
  });
  await complete;
  await new Promise((resolve) => setTimeout(resolve, 60));
  try {
    await task.steer("只处理三条", [], undefined, "note1");
    await task.steer("只处理三条", [], undefined, "note1");
  } finally {
    release();
  }
  assert.equal((await task.done).status, "succeeded");
  assert.equal(requests.length, 2);
  assert.equal(text(requests[1]).split("只处理三条").length, 2);
  assert.deepEqual(
    events.filter((e) => e.kind === "input"),
    [{ kind: "input", messageId: "note1", state: "applied" }],
  );
});

test("只归档公开工具原文，模型读摘录，工作记录保留完整输出", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "minibot-results-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const results = resultStore(dir);
  const stored = { ...session(), results };
  requests.length = 0;
  const raw = "a".repeat(25000) + "中段关键字" + "b".repeat(25000);
  const events: JobEvent[] = [];
  calls.push({ name: "lookup", args: {} });
  const outcome = await startAgent({
    serverUrl,
    model: model(64000),
    token: "t",
    session: stored,
    systemPrompt: "测试",
    prompt: "看结果",
    tools: [mockTool("lookup", async () => raw)],
    onEvent: (e) => events.push(e),
  }).done;
  assert.equal(outcome.status, "succeeded");
  const end = events.find((e) => e.kind === "tool_end");
  assert.equal(end?.output, raw);
  const id = text(requests.at(-1)).match(/local_[a-f0-9]{32}/)?.[0];
  assert.ok(id);
  assert.doesNotMatch(text(requests.at(-1)), /中段关键字/);
  assert.equal(await results.load(id), raw);
  const writes: string[] = [];
  stored.results = {
    load: results.load,
    async save(key) {
      writes.push(key);
    },
  };
  for (const [name, args] of [
    ["browser", {}],
    ["office", {}],
    ["read", { path: "device/private.txt" }],
  ] as const) {
    calls.push({ name, args });
    await startAgent({
      serverUrl,
      model: model(100000),
      token: "t",
      session: stored,
      systemPrompt: "测试",
      prompt: "隐私",
      tools: [mockTool(name, async () => raw)],
      onEvent: () => {},
    }).done;
  }
  assert.deepEqual(writes, []);
});

test("连续重复工具请求先提示，五次结果不变结束为部分完成", async (t) => {
  requests.length = 0;
  t.after(() => {
    calls.length = 0;
  });
  let count = 0;
  for (let i = 0; i < 14; i++) calls.push(lookCall);
  const outcome = await startAgent({
    serverUrl,
    token: "t",
    session: session(),
    model: model(100000),
    systemPrompt: "",
    prompt: "查一下",
    tools: [
      mockTool("look", async () => {
        count++;
        return "同样的结果";
      }),
    ],
    onEvent: () => {},
  }).done;
  assert.equal(outcome.status, "partial");
  assert.equal(count, 5);
  assert.match(text(requests[3]), /避免重复执行/);
});

test("网页预览一样但原文变化时继续，原文不变时换了结果编号也会提示并停止", async (t) => {
  let visits = 0;
  const fetch = globalThis.fetch;
  t.mock.method(globalThis, "fetch", (...args: Parameters<typeof fetch>) => {
    if (args[0] !== serverUrl + WEB_TOOL_PATH) return fetch(...args);
    visits++;
    return Promise.resolve(
      Response.json({
        kind: "results",
        results: [
          [
            {
              title: "更新",
              url: "https://example.test/",
              text: "x".repeat(1600) + Math.min(visits, 6),
            },
          ],
        ],
      }),
    );
  });
  t.after(() => {
    calls.length = 0;
  });
  for (let i = 0; i < 14; i++)
    calls.push({ name: "fetch_content", args: { url: "https://example.test/" } });
  const { result, sent } = await run();
  assert.equal(result.status, "partial", result.error);
  assert.equal(visits, 10);
  assert.match(text(sent.at(-1)), /重复了 4 次/);
  assert.doesNotMatch(text(sent.at(-1)), /fingerprint/);
});

test("完整请求包含工具和系统文字，固定部分导致的压缩留下计数，统计没有原文", async () => {
  const samples: ContextSample[] = [];
  const result = await startAgent({
    serverUrl,
    token: "t",
    session: session(history()),
    systemPrompt: "仅测试的内部内容" + "s".repeat(2400),
    prompt: "最近一条",
    model: model(2500),
    tools: [mockTool("look", async () => "x")],
    onEvent: () => {},
    onContext: (s) => samples.push(s),
  }).done;
  assert.equal(result.status, "succeeded", result.error);
  const sample = samples.at(-1)!;
  assert.equal(sample.kind, "main");
  assert.ok(sample.system >= 600);
  assert.ok(sample.tools > 0);
  assert.equal(sample.reason, "fixed");
  assert.equal(sample.compactions, 1);
  assert.equal(sample.input, 1);
  assert.ok(sample.estimated + sample.reserved < sample.window);
  assert.doesNotMatch(JSON.stringify(samples), /内部内容|最近一条|look/);
});

test("固定工具本身都放不下时避免把调用发给上游", async () => {
  requests.length = 0;
  const result = await startAgent({
    serverUrl,
    token: "t",
    session: session(),
    systemPrompt: "s".repeat(9000),
    prompt: "最近一条",
    model: model(1500),
    tools: [],
    onEvent: () => {},
  }).done;
  assert.equal(result.status, "failed");
  assert.match(result.error ?? "", /系统提示、工具/);
  assert.equal(requests.length, 0);
});

test("大清单先搜索再由 Pi 注册原生工具，撤权时移除，统计发现和回读结果", async () => {
  const mcpTools = Array.from({ length: 100 }, (_, i) => ({
    connection: "meetings",
    connectionId: "c",
    name: "mcp__meetings__lookup" + i,
    tool: "lookup" + i,
    description: (i === 72 ? "查会议纪要" : "同步标签") + "x".repeat(520),
    parameters: { type: "object", properties: {} },
  }));
  const chosen = mcpTools[72]!.name;
  const callsMade: string[] = [];
  let allowed = true;
  const ctx: FeatureContext = {
    job: {
      type: "job",
      jobId: "search",
      sessionId: "s",
      token: "t",
      bot: { id: "bot", name: "小王", prompt: "" },
      model: model(64000),
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools,
      attachments: [],
      prompt: "查会议纪要",
    },
    serverUrl,
    call: async (tool, args) => {
      callsMade.push(tool);
      if (tool === "mcp_discover")
        return {
          content: "",
          mcpTools: allowed ? mcpTools : mcpTools.filter((item) => item.name !== chosen),
        };
      if (tool === "read_result") return { content: JSON.stringify({ text: "结论" }) };
      assert.equal(tool, "mcp_tool");
      assert.equal((args as { name: string }).name, chosen);
      allowed = false;
      return { content: JSON.stringify({ resultId: "mcp_number" }) };
    },
  };
  const metrics: ContextSample[] = [];
  requests.length = 0;
  calls.push(
    { name: "tool_search", args: { query: "会议纪要" } },
    { name: chosen, args: {} },
    { name: "read_result", args: { id: "mcp_number" } },
    { name: "tool_search", args: { query: "会议纪要" } },
  );
  const runTask = startAgent({
    serverUrl,
    token: "t",
    model: ctx.job.model,
    systemPrompt: "",
    session: session(),
    tools: jobTools(ctx),
    nextTools: () => changedTools(ctx),
    prompt: ctx.job.prompt,
    onEvent: () => {},
    onContext: (s) => metrics.push(s),
  });
  const result = await runTask.done;
  assert.equal(result.status, "succeeded", result.error);
  assert.deepEqual(callsMade, ["mcp_discover", "mcp_tool", "read_result", "mcp_discover"]);
  assert.ok(declared(requests[0]!).includes("tool_search"));
  assert.ok(!declared(requests[0]!).includes(chosen));
  assert.ok(declared(requests[1]!).includes(chosen));
  assert.ok(!declared(requests.at(-1)!).includes(chosen));
  const stats = metrics.at(-1)!;
  assert.deepEqual(
    [stats.request, stats.searches, stats.matches, stats.reads, stats.readHits],
    [5, 2, 1, 1, 1],
  );
});

test("服务以长度结束的工具参数即使能解析也不执行、不续写、不记成已完成", async (t) => {
  requests.length = 0;
  cutTool = true;
  t.after(() => {
    cutTool = false;
    calls.length = 0;
  });
  calls.push({ name: "submit", args: { quantity: 1 } });
  const events: JobEvent[] = [];
  let writes = 0;
  const saved: Msg[] = [];
  const task = startAgent({
    serverUrl,
    token: "t",
    model: model(100000),
    systemPrompt: "",
    session: {
      ...session(),
      append: async (m) => {
        saved.push(m);
      },
    },
    tools: [
      mockTool("submit", async () => {
        writes++;
        return "ok";
      }),
    ],
    prompt: "提交一条",
    onEvent: (event) => events.push(event),
  });
  const result = await task.done;
  assert.equal(writes, 0);
  assert.equal(requests.length, 1);
  assert.equal(result.status, "partial", result.error);
  assert.match(result.error ?? "", /工具参数.*未执行/);
  assert.ok(!events.some((evt) => evt.kind === "tool_start"));
  assert.doesNotMatch(JSON.stringify(saved), /"type":"toolCall"/);
});
