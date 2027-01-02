// 团队记忆的端到端验证：真实的 runner 进程连上 server，Bot（faux 模型）调 team_memory 追加一条，server 存下并记下是哪个 Bot 改的，
// 下一次任务下发时带着它。不需要网络和凭证。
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
import type { Bot, MessagePage, TeamMemory } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-team-memory-e2e-"));

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 成员说「以后所有 Bot……」时调 team_memory 追加一条，拿到结果后转述；别的消息回一句固定的话。
function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.at(-1)!;
  if (last.role === "toolResult") return fauxAssistantMessage(fauxText(`记好了。${textOf(last)}`));
  if (textOf(last).includes("以后所有 Bot"))
    return fauxAssistantMessage(
      fauxToolCall("team_memory", { action: "append", text: "- 改配置文件之前先备份原文件" }),
      { stopReason: "toolUse" },
    );
  return fauxAssistantMessage(fauxText("好的"));
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("团队记忆的端到端流程", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;

  after(() => {
    runner?.kill();
    closeServer?.();
  });

  test("Bot 调 team_memory 追加一条 → 库里有了、记下是它改的 → 对话里是这次工具调用 → 下一次任务下发时带着它", async () => {
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 10 }, () => (context) => respond(context.messages)));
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
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`];
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home, MINIBOT_HOST_KEY: TEST_HOST_KEY },
      stdio: "inherit",
    });
    await until(() => deps.hub.machines().length === 1);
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
    const idle = () => deps.hub.running().length === 0;

    await web.post(`/api/chats/${bot.chatId}/messages`, {
      text: "以后所有 Bot 改配置文件之前都要先备份原文件",
    });
    await until(async () => idle() && (await messages()).length === 2);
    await deps.runs.settled();
    const reply = (await messages())[1]!;
    assert.equal(reply.run?.status, "succeeded");
    const call = reply.parts.find((p) => p.kind === "tool");
    assert.ok(call?.kind === "tool");
    assert.equal(call.tool, "team_memory");
    assert.equal(call.target, "append");
    assert.equal(call.state, "ok");
    const said = reply.parts.find((p) => p.kind === "text");
    assert.ok(said?.kind === "text");
    assert.match(said.text, /^记好了。已更新团队记忆/);

    const memory = (await web.get<TeamMemory>("/api/memory")).body;
    assert.equal(memory.text, "- 改配置文件之前先备份原文件");
    assert.equal(memory.updatedBy, bot.id);

    // 记下下发的团队记忆：真实的 runner 把它写进系统提示词（`apps/runner/src/jobs/prompt.ts`）。
    const sent: string[] = [];
    const startJob = deps.hub.startJob;
    deps.hub.startJob = (input, id) => {
      sent.push(input.teamMemory);
      return startJob(input, id);
    };
    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "看看磁盘" });
    await until(async () => idle() && (await messages()).length === 4);
    await deps.runs.settled();
    assert.deepEqual(sent, ["- 改配置文件之前先备份原文件"]);

    runner.kill();
    await until(() => deps.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
