import assert from "node:assert/strict";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { JobEvent, JobModel } from "@minibot/protocol";
import { SUMMARY_PROMPT } from "#skills/builtin.ts";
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
// 每次主任务请求取出一个工具调用或故障，取完之后回复文字。
const calls: ({ name: string; args: object } | { error: string } | "断流")[] = [];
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
      const id = `c${requests.length}`;
      for (const event of [
        { type: "start" },
        { type: "toolcall_start", contentIndex: 0, id, toolName: call.name },
        { type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(call.args) },
        { type: "toolcall_end", contentIndex: 0 },
        { type: "done", reason: "toolUse", usage },
      ])
        res.write(`data: ${JSON.stringify(event)}\n\n`);
      return res.end();
    }
    for (const event of [
      { type: "start" },
      { type: "text_start", contentIndex: 0 },
      { type: "text_delta", contentIndex: 0, delta: "好" },
      { type: "text_end", contentIndex: 0 },
      { type: "done", reason: "stop", usage },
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
    contextWindow: 400,
    session: session(history),
  });
  assert.equal(result.status, "succeeded");
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.options.reasoning, undefined);
  assert.equal(sent[1]!.options.reasoning, "high");
});

// 上下文 1000：这段历史约 800 token，超过 75%、没到 90%。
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
  const { result, sent } = await run({ contextWindow: 1000, session: session(history()) });
  assert.equal(result.status, "succeeded");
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
