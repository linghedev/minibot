// 对话的端到端验证：真实的 runner 进程连上 server，经 HTTP 接口建账号、发消息，Bot 的回复经 `/ws` 的事件流式推给网页并落库；
// 模型是 pi 的 faux 模型，不需要网络和凭证。覆盖：工具调用的开始和结束、文字、用量、同一个对话里的下一条消息接着上下文。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Message as PiMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { Bot, Chat, Machine, Message, MessagePage, ServerEvent } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { FakeSocket, TEST_HOST_KEY } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 第一条消息先读取团队记忆再回答，避免依赖本机的文件和命令隔离；之后的消息回答「这段上下文里收到过几条消息、上一条说的是什么」，用来确认会话接上了。
function respond(messages: PiMessage[]): AssistantMessage {
  const asks = messages.filter((m) => m.role === "user").map(textOf);
  const last = messages.at(-1)!;
  if (asks.length === 1 && last.role === "user")
    return fauxAssistantMessage(fauxToolCall("team_memory", { action: "read" }), {
      stopReason: "toolUse",
    });
  if (asks.length === 1) return fauxAssistantMessage(fauxText(`查询结果：${textOf(last).trim()}`));
  const previous = asks.at(-2)!.split("\n").at(-1);
  return fauxAssistantMessage(fauxText(`这是第 ${asks.length} 条，上一条是「${previous}」`));
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("对话的端到端流程", { skip: skipWithoutDatabase }, () => {
  let home: string;
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  const events: ServerEvent[] = [];
  const browser = new FakeSocket();
  const faux = fauxProvider({
    provider: "faux",
    models: [{ id: "e2e", contextWindow: 100_000 }],
  });

  after(async () => {
    browser.close();
    runner?.kill();
    if (deps) {
      await until(() => deps.hub.machines().length === 0);
      await deps.runs.closeGroups();
      await deps.runs.settled();
      await deps.persist.settled();
    }
    closeServer?.();
    if (home) rmSync(home, { force: true, recursive: true });
  });
  const t = useTestDatabase();

  before(async () => {
    home = mkdtempSync(join(tmpdir(), "minibot-chat-e2e-"));
    const models = await createModels(join(home, "pi"));
    models.registerNativeProvider(faux.provider);
    deps = await testDeps(t.db, { models });

    // 装配好的 HTTP 应用里已经有 `/api/stream`：runner 进程经它请求模型。
    const app = deps.http;
    const server = serve({ fetch: app.fetch, port: 0 });
    await new Promise((r) => server.once("listening", r));
    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) =>
      wss.handleUpgrade(req, socket, head, (ws) => deps.hub.attach(ws)),
    );
    closeServer = () => server.close();
    const { port } = server.address() as AddressInfo;

    const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`];
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home, MINIBOT_HOST_KEY: TEST_HOST_KEY },
      stdio: "inherit",
    });
    await until(() => deps.hub.machines().length === 1);
    await deps.persist.settled();

    web = testClient(app);
    const setup = await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    assert.equal(setup.status, 200);
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/e2e" })).status, 200);

    // 网页的 `/ws` 连接：收下全部事件。
    browser.send = (text) => void events.push(JSON.parse(text));
    deps.events.attach(
      browser.asWebSocket(),
      (await deps.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
  });

  test("建账号 → 发消息 → 收到流式事件 → 落库 → 同一个对话再发一条接着上下文", async () => {
    events.length = 0;
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const systemPrompts: string[] = [];
    faux.setResponses(
      Array.from({ length: 20 }, () => (context) => {
        const system = context.messages.find((m) => m.role === "system");
        systemPrompts.push(system ? textOf(system) : "");
        return respond(context.messages);
      }),
    );
    const sent = await web.post<Message>(`/api/chats/${bot.chatId}/messages`, {
      text: "团队记忆里有什么",
    });
    assert.equal(sent.status, 200);
    const runEnded = () => events.some((e) => e.type === "run" && e.run.endedAt !== undefined);
    await until(runEnded);

    const reply = events
      .filter((e) => e.type === "message")
      .map((e) => e.message)
      .find((m) => m.author.kind === "bot")!;
    assert.deepEqual([reply.parts, reply.run?.status], [[], "running"]);
    const parts = events.filter((e) => e.type === "part" && e.messageId === reply.id);
    const states = parts.map((e) =>
      e.type === "part" && e.part.kind === "tool" ? e.part.state : e.type === "part" && e.part.kind,
    );
    assert.deepEqual(states, ["running", "ok", "text"]);
    const ran = events.findLast((e) => e.type === "run")!;
    const stats = events.flatMap((e) =>
      e.type === "run" && e.run.status === "running" && e.run.context
        ? [e.run.context.request]
        : [],
    );
    assert.deepEqual(stats, [1, 2]);
    assert.ok(ran.type === "run" && ran.run.status === "succeeded" && ran.botId === bot.id);

    await deps.runs.settled();
    const page = (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body;
    const saved = page.messages.at(-1)!;
    assert.equal(saved.id, reply.id);
    assert.equal(saved.run?.status, "succeeded");
    assert.deepEqual(saved.run?.context, ran.run.context);
    assert.equal(saved.run?.context?.request, 2);
    assert.ok(saved.run!.context!.tools > 0 && saved.run!.context!.results > 0);
    assert.deepEqual(saved.parts, [
      {
        kind: "tool",
        id: (saved.parts[0] as { id: string }).id,
        tool: "team_memory",
        target: "read",
        state: "ok",
        output: "团队记忆是空的。",
      },
      { kind: "text", text: "查询结果：团队记忆是空的。" },
    ]);
    assert.deepEqual(deps.hub.running(), []);

    // 工作环境改名后，下一轮提示词使用网页设置的新名称。
    const [machine] = (await web.get<Machine[]>("/api/machines")).body as [Machine];
    assert.equal((await web.patch(`/api/machines/${machine.id}`, { name: "web-01" })).status, 200);
    assert.match(systemPrompts.at(-1)!, /工作环境为「主机」/);
    events.length = 0;
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "刚才你说了什么" });
    await until(runEnded);
    await deps.runs.settled();
    assert.match(systemPrompts.at(-1)!, /工作环境为「web-01」/);
    const next = (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;
    assert.deepEqual(next.at(-1)!.parts, [
      { kind: "text", text: "这是第 2 条，上一条是「团队记忆里有什么」" },
    ]);
  });

  test("自动接话 → 公开联系同事 → 同事回复 → 发起者汇总一次 → 沿用群上下文追问", async () => {
    const create = async (name: string, prompt: string) => {
      const response = await web.post<Bot>("/api/bots", { name, prompt });
      assert.equal(response.status, 200);
      return response.body;
    };
    const editor = await create("编辑", "写上新文案");
    const sales = await create("销售", "查今年的库存");
    const group = await web.post<Chat>("/api/chats", {
      name: "发布群",
      memberBotIds: [editor.id, sales.id],
      autoReply: true,
    });
    assert.equal(group.status, 200);
    const path = "/api/chats/" + group.body.id + "/messages";
    const history = async () => (await web.get<MessagePage>(path)).body.messages;
    const calls: { text: string; tools: string[] }[] = [];
    const task = "请核对上新库存";
    const answer = "本周有二十箱。";
    const report = "本周上新，限量二十箱。";
    faux.setResponses(
      Array.from({ length: 12 }, () => (context) => {
        const { messages } = context;
        const last = messages.at(-1)!;
        const text = textOf(last);
        const tools = messages.flatMap((m) =>
          m.role === "system" ? (m.toolsAdded?.map((tool) => tool.name) ?? []) : [],
        );
        calls.push({ text, tools });
        if (text.startsWith('{"candidates":')) {
          const choices = JSON.parse(text).candidates as { name: string; number: number }[];
          return fauxAssistantMessage(
            fauxText(JSON.stringify([choices.find((c) => c.name === "编辑")?.number])),
          );
        }
        if (last.role === "toolResult") return fauxAssistantMessage(fauxText("已经请销售核对。"));
        if (text.includes("只保留数量")) return fauxAssistantMessage(fauxText("二十箱。"));
        if (text.includes("缩短一半")) return fauxAssistantMessage(fauxText("新品限量二十箱。"));
        if (text.includes("跟进一次")) return fauxAssistantMessage(fauxText(report));
        if (text.includes("来自 编辑 的公开请求")) return fauxAssistantMessage(fauxText(answer));
        return fauxAssistantMessage(
          fauxToolCall("message_bot", { bot: "销售", text: task, reportBack: true }),
          { stopReason: "toolUse" },
        );
      }),
    );
    events.length = 0;
    const sent = await web.post<Message>(path, {
      text: "写上新文案，库存请找同事确认，最后告诉我",
    });
    assert.equal(sent.status, 200);
    const ended = () =>
      events.filter((e) => e.type === "run" && e.run.endedAt !== undefined).length;
    await until(
      () => ended() >= 3 || events.some((e) => e.type === "part" && e.part.kind === "notice"),
    );
    await deps.runs.settled();
    const saved = await history();
    assert.equal(saved.length, 5, JSON.stringify(saved.map((m) => m.parts)));
    assert.deepEqual(
      saved.map((m) => m.id),
      events.flatMap((e) => (e.type === "message" ? [e.message.id] : [])),
    );
    assert.deepEqual(
      saved.slice(1).map((m) => m.author.id),
      [editor.id, editor.id, sales.id, editor.id],
    );
    const [, first, request, result, summary] = saved;
    assert.equal(first?.run?.status, "succeeded");
    assert.ok(
      first?.parts.some((p) => p.kind === "tool" && p.tool === "message_bot" && p.state === "ok"),
    );
    assert.equal(request?.reference?.id, sent.body.id);
    assert.deepEqual(request?.parts, [{ kind: "text", text: "@销售 " + task }]);
    assert.equal(result?.reference?.id, request?.id);
    assert.equal(summary?.reference?.id, result?.id);
    assert.deepEqual(result?.parts, [{ kind: "text", text: answer }]);
    assert.deepEqual(summary?.parts, [{ kind: "text", text: report }]);
    assert.equal(calls.length, 5);
    assert.equal(calls[0]!.tools.length, 0);
    assert.ok(calls[1]!.tools.includes("message_bot"));
    for (const msg of [result, summary]) assert.equal(msg?.run?.independent, true);
    const independent = calls.filter(
      (c) => c.text.includes("来自 编辑 的公开请求") || c.text.includes("跟进一次"),
    );
    assert.equal(independent.length, 2);
    for (const call of independent) {
      assert.match(call.text, /写上新文案/);
      for (const name of [
        "delegate_task",
        "message_bot",
        "im",
        "device",
        "computer",
        "routine",
        "session_search",
        "team_brief",
      ])
        assert.ok(!call.tools.includes(name), name);
    }
    assert.ok(independent.some((c) => c.text.includes(answer)));
    // 最后一条是编辑的独立汇总，引用的是销售。原成员的短追问仍应直接交给编辑的普通群会话。
    assert.equal((await web.post(path, { text: "缩短一半" })).status, 200);
    await until(() => ended() >= 4);
    await deps.runs.settled();
    assert.equal(calls.length, 6);
    const shorter = (await history()).at(-1)!;
    assert.equal(shorter.author.id, editor.id);
    assert.equal(shorter.run?.independent, undefined);
    assert.match(calls.at(-1)!.text, /本周上新，限量二十箱/);
    assert.deepEqual(shorter.parts, [{ kind: "text", text: "新品限量二十箱。" }]);
    assert.equal((await web.post(path, { text: "只保留数量", replyTo: summary!.id })).status, 200);
    await until(() => ended() >= 5);
    await deps.runs.settled();
    assert.equal(calls.length, 7);
    assert.match(calls.at(-1)!.text, /本周上新，限量二十箱/);
    assert.deepEqual((await history()).at(-1)!.parts, [{ kind: "text", text: "二十箱。" }]);
    assert.deepEqual(deps.hub.running(), []);
  });
});
