// 真实 runner 通过工具写表，模拟模型把收到的行号带回对话。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  type AssistantMessage,
  type Message as PiMessage,
  fauxAssistantMessage,
  fauxProvider,
  fauxText,
  fauxToolCall,
} from "@earendil-works/pi-ai";
import type { Bot, MessagePage, SharedTable } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.at(-1)!;
  if (last.role === "toolResult") return fauxAssistantMessage(fauxText(textOf(last)));
  if (textOf(last).includes("查询"))
    return fauxAssistantMessage(
      fauxToolCall("shared_table", { action: "read", table: "需求池", query: "快捷搜索" }),
      { stopReason: "toolUse" },
    );
  const id = /#(\d+)/.exec(textOf(last))?.[1];
  const args = id
    ? { action: "update", table: "需求池", id: Number(id), cells: { 阶段: "进行中" } }
    : { action: "add", table: "需求池", rows: [{ 需求: "快捷搜索", 阶段: "待评估" }] };
  return fauxAssistantMessage(fauxToolCall("shared_table", args), { stopReason: "toolUse" });
}
async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("共享数据表", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps | undefined;

  test("在对话里新增再更新同一行，网页看到修改人和回执", async (context) => {
    const home = mkdtempSync(join(tmpdir(), "minibot-tables-e2e-"));
    context.after(async () => {
      runner?.kill();
      if (deps) {
        await until(() => deps!.hub.machines().length === 0);
        await deps.persist.settled();
      }
      closeServer?.();
      rmSync(home, { recursive: true, force: true });
    });
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [{ id: "e2e", contextWindow: 100_000 }],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 16 }, () => (ctx) => respond(ctx.messages)));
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
    const agentDir = join(home, "pi");
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home, PI_CODING_AGENT_DIR: agentDir },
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

    const table = async () =>
      (await web.get<SharedTable[]>("/api/tables")).body.find((item) => item.name === "需求池")!;
    async function ask(text: string, count: number) {
      await web.post(`/api/chats/${bot.chatId}/messages`, { text });
      await until(async () => idle() && (await messages()).length === count);
      await deps!.runs.settled();
      const reply = (await messages()).at(-1)!;
      assert.equal(reply.run?.status, "succeeded");
      const tool = reply.parts.find((p) => p.kind === "tool");
      assert.equal(tool?.tool, "shared_table");
      assert.ok(tool.output);
      return reply.parts.find((p) => p.kind === "text")?.text;
    }
    const added = await ask("在需求池加一行快捷搜索", 2);
    const row = (await table()).rows.at(-1)!;
    assert.ok(added?.includes("已新增 #" + row.id));
    assert.equal(row.updatedBy, "Bot · " + bot.name);
    const found = await ask("查询需求池里的快捷搜索", 4);
    assert.ok(found?.includes('"id":' + row.id));
    assert.ok(!found?.includes("手机上查看周报"));
    const updated = await ask("需求池 #" + row.id + " 改为进行中", 6);
    assert.ok(updated?.includes("已更新 #" + row.id));
    assert.deepEqual((await table()).rows.at(-1)!.cells, { 需求: "快捷搜索", 阶段: "进行中" });
  });
});
