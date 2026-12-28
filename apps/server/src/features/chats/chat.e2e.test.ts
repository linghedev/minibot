// 对话的端到端验证：真实的 runner 进程连上 server，经 HTTP 接口建账号、发消息，Bot 的回复经 `/ws` 的事件流式推给网页并落库；
// 模型是 pi 的 faux 模型，不需要网络和凭证。覆盖：工具调用的开始和结束、文字、用量、同一个对话里的下一条消息接着上下文。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Message as PiMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type {
  Bot,
  Comparison,
  Machine,
  Message,
  MessagePage,
  ServerEvent,
} from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { FakeSocket, TEST_HOST_KEY } from "#testing/runner.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-chat-e2e-"));

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 第一条消息先跑一条命令再回答；之后的消息回答「这段上下文里收到过几条消息、上一条说的是什么」，用来确认会话接上了。
function respond(messages: PiMessage[]): AssistantMessage {
  const asks = messages.filter((m) => m.role === "user").map(textOf);
  if (asks.at(-1)?.includes("并排试答")) return fauxAssistantMessage(fauxText("独立回答"));
  const last = messages.at(-1)!;
  if (asks.length === 1 && last.role === "user")
    return fauxAssistantMessage(fauxToolCall("bash", { command: "echo disk-ok" }), {
      stopReason: "toolUse",
    });
  if (asks.length === 1) return fauxAssistantMessage(fauxText(`磁盘正常：${textOf(last).trim()}`));
  if (asks.at(-1)?.includes("发布窗口为周三下午"))
    return fauxAssistantMessage(fauxText("周三下午发布。"));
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
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;

  after(() => {
    runner?.kill();
    closeServer?.();
  });

  test("建账号 → 发消息 → 收到流式事件 → 落库 → 同一个对话再发一条接着上下文", async () => {
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    // 每次请求模型时的系统提示词，按先后。
    const systemPrompts: string[] = [];
    let lastRequest = "";
    faux.setResponses(
      Array.from({ length: 20 }, () => (context) => {
        // runner 的 pi 把系统提示词规范化成了 `messages` 里的第一条 `system` 消息。
        const system = context.messages.find((m) => (m.role as string) === "system");
        systemPrompts.push(system ? textOf(system as PiMessage) : "");
        lastRequest = textOf(context.messages.findLast((m) => m.role === "user")!);
        return respond(context.messages);
      }),
    );
    const deps: TestDeps = await testDeps(t.db, { models });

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
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`, "--key", TEST_HOST_KEY];
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home },
      stdio: "inherit",
    });
    await until(() => deps.hub.machines().length === 1);
    await deps.persist.settled();

    const web = testClient(app);
    const setup = await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    assert.equal(setup.status, 200);
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/e2e" })).status, 200);
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];

    // 网页的 `/ws` 连接：收下全部事件。
    const events: ServerEvent[] = [];
    const browser = new FakeSocket();
    browser.send = (text) => void events.push(JSON.parse(text));
    deps.events.attach(browser.asWebSocket(), {
      sessionId: "s",
      member: { id: "u", name: "老板", email: "boss@example.com" },
    });

    const sent = await web.post<Message>(`/api/chats/${bot.chatId}/messages`, {
      text: "这台机器现在什么情况",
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
        tool: "bash",
        target: "echo disk-ok",
        state: "ok",
        output: "disk-ok\n",
      },
      { kind: "text", text: "磁盘正常：disk-ok" },
    ]);
    assert.deepEqual(deps.hub.running(), []);

    // 工作环境改名后，下一轮提示词使用网页设置的新名称。
    const [machine] = (await web.get<Machine[]>("/api/machines")).body as [Machine];
    assert.equal((await web.patch(`/api/machines/${machine.id}`, { name: "web-01" })).status, 200);
    assert.match(systemPrompts.at(-1)!, /工作环境为「主机」/);
    await web.post("/api/glossary", {
      name: "北斗",
      definition: "团队发布平台",
      category: "产品",
      aliases: ["BD"],
      avoided: ["旧后台"],
    });
    events.length = 0;
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "刚才你说了什么？再介绍 BD" });
    await until(runEnded);
    await deps.runs.settled();
    assert.match(systemPrompts.at(-1)!, /工作环境为「web-01」/);
    assert.match(lastRequest, /团队术语表/);
    assert.match(lastRequest, /北斗/);
    assert.match(lastRequest, /旧后台/);
    const next = (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;
    assert.deepEqual(next.at(-2)!.parts, [{ kind: "text", text: "刚才你说了什么？再介绍 BD" }]);
    assert.deepEqual(next.at(-1)!.parts, [
      { kind: "text", text: "这是第 2 条，上一条是「这台机器现在什么情况」" },
    ]);

    const base = (await web.post<{ id: string }>("/api/knowledge", { name: "项目手册" })).body;
    const path = `/api/knowledge/${base.id}`;
    await web.post(path + "/documents", {
      kind: "text",
      name: "流程.md",
      text: "发布窗口为周三下午",
    });
    await web.patch(path + "/bindings", { botId: bot.id, bound: true });
    events.length = 0;
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "发布窗口是什么时候？" });
    await until(runEnded);
    await deps.runs.settled();
    const beforeComparison = (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body
      .messages;
    const result = beforeComparison.at(-1)!;
    assert.deepEqual(result.parts[0], { kind: "text", text: "周三下午发布。" });
    assert.match(JSON.stringify(result.parts[1]), /流程.md.*发布窗口为周三下午/);
    assert.ok(
      events.some(
        (e) => e.type === "part" && e.part.kind === "text" && e.part.text.includes("流程.md"),
      ),
    );

    const other = await web.post<Bot>("/api/bots", {
      name: "同事",
      machineId: machine.id,
      prompt: "",
    });
    assert.equal(other.status, 200);
    const comparison = "/api/chats/" + bot.chatId + "/comparison";
    const started = await web.post<Comparison>(comparison, {
      action: "start",
      question: "并排试答",
      botIds: [bot.id, other.body.id],
    });
    assert.equal(started.status, 200);
    const read = async () => (await web.get<Comparison>(comparison)).body.answers;
    await until(async () => (await read()).every((a) => a.status !== "running"));
    const answers = await read();
    assert.deepEqual(
      answers.map((a) => a.text),
      ["独立回答", "独立回答"],
      JSON.stringify(answers),
    );
    assert.deepEqual(
      (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages,
      beforeComparison,
    );

    // 在临时库删掉之前结束 runner，让它断开的记录写完。
    runner.kill();
    await until(() => deps.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
