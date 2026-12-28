// 连接（MCP）的端到端验证：真实的 runner 进程连上 server，Bot（faux 模型）在一次任务里先用 mcp 加一条不要凭证的连接，
// 紧接着调用它提供的工具（runner 随 mcp 的结果换上新的工具清单）；对话里那两行工具调用分别带着 connection 和 mcp 字段。
// 再加一条要凭证的连接：回复里出现凭证卡片，经接口填上后卡片变成已填写、对话里出现「填写了…已连上」那一行，下一次任务就带上它的工具。
// 不需要网络和凭证。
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
import type { BoardTask, Bot, Connection, MessagePage } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { type FakeHttpMcp } from "#testing/mcp-fake.ts";
import { startTestMcp } from "./mcp-network.fixture.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-mcp-e2e-"));
const TOKEN = "e2e-token-0a1b2c";

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 「接上本地」：先 add，拿到结果后马上调新工具，最后转述结果。「接上远程」：add 一条要凭证的。「用远程」：调远程的 echo。
// 换了工具清单之后 pi 在请求前加一条系统消息（新增了哪些工具），找最后一条时跳过它。
function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.findLast((m) => (m.role as string) !== "system")!;
  if (last.role === "toolResult") {
    if (last.toolName === "mcp" && textOf(last).includes("mcp__local__echo"))
      return fauxAssistantMessage(fauxToolCall("mcp__local__echo", { text: "同一次任务" }), {
        stopReason: "toolUse",
      });
    return fauxAssistantMessage(fauxText(`完成：${textOf(last)}`));
  }
  const ask = textOf(last);
  if (ask.includes("用远程"))
    return fauxAssistantMessage(fauxToolCall("mcp__remote__echo", { text: "远程" }), {
      stopReason: "toolUse",
    });
  if (ask.includes("接上远程"))
    return fauxAssistantMessage(
      fauxToolCall("mcp", {
        action: "add",
        name: "remote",
        url: fake.url,
        headers: { Authorization: "Bearer ${secret:REMOTE_TOKEN}" },
        secretHints: { REMOTE_TOKEN: "在设置页生成" },
      }),
      { stopReason: "toolUse" },
    );
  return fauxAssistantMessage(
    fauxToolCall("mcp", {
      action: "add",
      name: "local",
      url: open.url,
    }),
    { stopReason: "toolUse" },
  );
}

// `fake` 要凭证才放行，`open` 不要。
let fake: FakeHttpMcp;
let open: FakeHttpMcp;

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("连接的端到端流程", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps | undefined;

  after(async () => {
    runner?.kill();
    closeServer?.();
    await deps?.connections.close();
    await fake?.stop();
    await open?.stop();
  });

  test("一次任务里加上连接并马上调用；要凭证的填了凭证之后下一次任务能用", async () => {
    fake = await startTestMcp({ auth: `Bearer ${TOKEN}` });
    open = await startTestMcp();
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 20 }, () => (context) => respond(context.messages)));
    deps = await testDeps(t.db, { models });

    // 装配好的 HTTP 应用里已经有 `/api/stream`：runner 进程经它请求模型。
    const app = deps.http;
    const server = serve({ fetch: app.fetch, port: 0 });
    await new Promise((r) => server.once("listening", r));
    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) =>
      wss.handleUpgrade(req, socket, head, (ws) => deps!.hub.attach(ws)),
    );
    closeServer = () => server.close();
    const { port } = server.address() as AddressInfo;

    const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`, "--key", TEST_HOST_KEY];
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home },
      stdio: "inherit",
    });
    await until(() => deps!.hub.machines().length === 1);
    await deps.persist.settled();

    const web = testClient(app);
    await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    await web.patch("/api/settings", { defaultModel: "faux/e2e" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const messages = async () =>
      (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;
    const idle = () => deps!.hub.running().length === 0;
    const send = async (text: string, count: number) => {
      await web.post(`/api/chats/${bot.chatId}/messages`, { text });
      await until(async () => idle() && (await messages()).length >= count);
      await deps!.runs.settled();
    };

    await send("接上本地的服务", 2);
    const reply = (await messages())[1]!;
    assert.equal(reply.run?.status, "succeeded");
    const [add, echo, said] = reply.parts;
    assert.equal(add?.kind === "tool" && add.state, "ok");
    assert.deepEqual(add?.kind === "tool" && add.connection, {
      action: "add",
      name: "local",
      owner: { kind: "bot", botId: bot.id },
    });
    assert.equal(echo?.kind === "tool" && echo.tool, "mcp__local__echo");
    assert.equal(echo?.kind === "tool" && echo.mcp?.tool, "echo");
    assert.equal(echo?.kind === "tool" && echo.output, "同一次任务");
    assert.deepEqual(said, { kind: "text", text: "完成：同一次任务" });

    await send("接上远程的服务", 4);
    const pendingReply = (await messages())[3]!;
    const boardStatus = async () =>
      (await web.get<BoardTask[]>("/api/board")).body.find(
        (task) => task.id === pendingReply.run?.id,
      )?.status;
    assert.equal(await boardStatus(), "waiting");
    const card = pendingReply.parts.find((p) => p.kind === "secret");
    assert.equal(card?.kind === "secret" && card.state, "waiting");
    assert.equal(
      card?.kind === "secret" && card.hint,
      `凭证将发送到 ${new URL(fake.url).origin}。 在设置页生成`,
    );
    const remote = (await web.get<Connection[]>("/api/connections")).body.find(
      (c) => c.name === "remote",
    )!;
    assert.equal(remote.status, "waiting");
    await web.put(`/api/connections/${remote.id}/secrets/REMOTE_TOKEN`, { value: TOKEN });
    await until(async () => (await messages()).some((m) => m.parts[0]?.kind === "secret-filled"));
    const filled = (await messages())[3]!.parts.find((p) => p.kind === "secret");
    assert.equal(filled?.kind === "secret" && filled.state, "filled");
    assert.equal(await boardStatus(), "succeeded");

    await send("用远程的服务", 7);
    const last = (await messages()).at(-1)!;
    assert.deepEqual(last.parts.at(-1), { kind: "text", text: "完成：远程" });
    assert.equal(fake.authorizations.at(-1), `Bearer ${TOKEN}`);

    runner.kill();
    await until(() => deps!.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
