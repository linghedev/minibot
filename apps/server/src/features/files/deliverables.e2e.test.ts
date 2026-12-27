// 成果的端到端验证：真实的 runner 进程连上 server，Bot（faux 模型）先用 write 写一份报告，再用 deliver 交付它，
// 然后试着交付一个目录（应该失败并提示先打包）。回复里那次成功的 deliver 调用后面跟着一张成果卡片，文件能下载。不需要网络和凭证。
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
import type { Bot, Deliverable, MessagePage } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY, skipWorkspaceFiles } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-deliver-e2e-"));
const report = "outputs/report.md";

// 按已经有几次工具结果决定下一步：写文件 → 交付 → 交付目录 → 说结论。
function respond(messages: PiMessage[]): AssistantMessage {
  const results = messages.filter((m) => m.role === "toolResult").length;
  const step = [
    () => fauxToolCall("write", { path: report, content: "# 报告\n磁盘 40%\n" }),
    () => fauxToolCall("deliver", { path: report, note: "磁盘报告" }),
    () => fauxToolCall("deliver", { path: "outputs" }),
  ][results];
  if (step) return fauxAssistantMessage(step(), { stopReason: "toolUse" });
  return fauxAssistantMessage(fauxText("磁盘 40%，详情见报告。"));
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("成果的端到端流程", { skip: skipWithoutDatabase || skipWorkspaceFiles }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps | undefined;

  after(() => {
    runner?.kill();
    closeServer?.();
  });

  test("Bot 写好报告用 deliver 交付 → 回复里有卡片、文件能下载；交付目录时失败并提示先打包", async () => {
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 10 }, () => (context) => respond(context.messages)));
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
    const res = await web.post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    const cookie = res.setCookie.map((line) => line.split(";")[0]).join("; ");
    await web.patch("/api/settings", { defaultModel: "faux/e2e" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const messages = async () =>
      (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;

    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "检查磁盘，写一份报告给我" });
    await until(async () => deps!.hub.running().length === 0 && (await messages()).length === 2);
    await deps.runs.settled();
    const reply = (await messages())[1]!;
    assert.equal(reply.run?.status, "succeeded");
    const kinds = reply.parts.map((p) => (p.kind === "tool" ? `${p.tool}:${p.state}` : p.kind));
    assert.deepEqual(kinds, ["write:ok", "deliver:ok", "deliverable", "deliver:error", "text"]);
    const deliverCall = reply.parts[1]!;
    const card = reply.parts[2]!;
    assert.ok(deliverCall.kind === "tool" && card.kind === "deliverable");
    assert.equal(card.toolCallId, deliverCall.id);
    assert.equal(card.note, "磁盘报告");
    assert.deepEqual([card.file.name, card.file.preview], ["report.md", "markdown"]);
    const dirCall = reply.parts[3]!;
    assert.ok(dirCall.kind === "tool");
    assert.match(dirCall.output ?? "", /是一个目录.*先打包/);

    const [listed] = (await web.get<Deliverable[]>(`/api/bots/${bot.id}/deliverables`)).body;
    assert.equal(listed?.messageId, reply.id);
    const file = await app.request(`/api/files/${card.file.id}`, { headers: { cookie } });
    assert.equal(await file.text(), "# 报告\n磁盘 40%\n");

    runner.kill();
    await until(() => deps!.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
