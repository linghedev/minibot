// 例行任务的端到端验证：真实的 runner 进程连上 server，Bot（faux 模型）在对话里调 routine 工具建一条例行任务，
// 经接口立即触发，对话里出现以例行任务为作者的指令和 Bot 的回复，Bot 这次用的是一个新的会话。不需要网络和凭证。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, mkdtempSync } from "node:fs";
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
  MessagePage,
  Routine,
  RoutineHistoryPage,
  TriggerResult,
} from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { eq } from "drizzle-orm";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { runs } from "#core/db/schema/index.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY } from "#testing/runner.ts";
import { testClient } from "#testing/client.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-routine-e2e-"));

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");

// 成员让它建例行任务时调 routine，拿到结果后把结果转述出来；例行任务触发时（提示词里有 [巡检]）回一句固定的话。
function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.at(-1)!;
  if (last.role === "toolResult") return fauxAssistantMessage(fauxText(`建好了。${textOf(last)}`));
  const ask = textOf(last);
  if (ask.includes("[巡检]")) return fauxAssistantMessage(fauxText("巡检完成，磁盘正常"));
  return fauxAssistantMessage(
    fauxToolCall("routine", {
      action: "create",
      name: "每日巡检",
      instruction: "[巡检] 查一下磁盘",
      cron: "0 9 * * 1-5",
    }),
    { stopReason: "toolUse" },
  );
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("例行任务的端到端流程", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;
  let deps: TestDeps | undefined;

  after(() => {
    deps?.routines.stop();
    runner?.kill();
    closeServer?.();
  });

  test("Bot 调 routine 建好 → 库里有了 → 立即触发 → 对话里是例行任务的指令和 Bot 的回复，同一个触发标记，新的会话", async () => {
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
    const args = [cli, "runner", "--server", `http://127.0.0.1:${port}`];
    runner = spawn(process.execPath, [...args, "--name", "主机", "--host"], {
      env: { ...process.env, MINIBOT_HOME: home, MINIBOT_HOST_KEY: TEST_HOST_KEY },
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
    await web.patch("/api/settings", { defaultModel: "faux/e2e", timezone: "Asia/Shanghai" });
    const [bot] = (await web.get<Bot[]>("/api/bots")).body as [Bot];
    const messages = async () =>
      (await web.get<MessagePage>(`/api/chats/${bot.chatId}/messages`)).body.messages;
    const idle = () => deps!.hub.running().length === 0;

    await web.post(`/api/chats/${bot.chatId}/messages`, { text: "以后每个工作日 9 点巡检磁盘" });
    await until(async () => idle() && (await messages()).length === 2);
    await deps.runs.settled();
    const reply = (await messages())[1]!;
    assert.equal(reply.run?.status, "succeeded");
    const said = reply.parts.find((p) => p.kind === "text");
    assert.ok(said?.kind === "text");
    assert.match(said.text, /^建好了。已创建例行任务：/);
    assert.match(said.text, /下次触发：\d{4}-\d{2}-\d{2} 09:00（周.）（Asia\/Shanghai）/);

    const [routine] = (await web.get<Routine[]>(`/api/bots/${bot.id}/routines`)).body as [Routine];
    assert.equal(routine.name, "每日巡检");
    assert.equal(routine.chatId, bot.chatId);
    assert.deepEqual(routine.schedule, {
      kind: "cron",
      cron: "0 9 * * 1-5",
      text: "工作日 09:00",
      timezone: "Asia/Shanghai",
    });
    assert.ok(routine.nextAt && routine.nextAt > Date.now());
    assert.match(said.text, new RegExp(`id：${routine.id}`));

    const { fireId } = (await web.post<TriggerResult>(`/api/routines/${routine.id}/trigger`)).body;
    await until(async () => idle() && (await messages()).length === 4);
    await deps.runs.settled();
    await deps.routines.settled();
    const [instruction, answer] = (await messages()).slice(2);
    assert.deepEqual(instruction!.author, {
      kind: "routine",
      id: routine.id,
      botId: bot.id,
      name: "每日巡检",
      via: "manual",
    });
    assert.deepEqual(instruction!.parts, [{ kind: "text", text: "[巡检] 查一下磁盘" }]);
    assert.equal(instruction!.fireId, fireId);
    assert.equal(answer!.fireId, fireId);
    assert.deepEqual(answer!.parts, [{ kind: "text", text: "巡检完成，磁盘正常" }]);

    const [run] = await t.db.select().from(runs).where(eq(runs.id, answer!.run!.id));
    assert.notEqual(run!.sessionId, bot.chatId);
    assert.equal(run!.fireId, fireId);
    const sessions = join(home, "bots", bot.id, "sessions");
    assert.ok(existsSync(join(sessions, `${run!.sessionId}.jsonl`)));
    assert.ok(existsSync(join(sessions, `${bot.chatId}.jsonl`)));

    const latest = (await web.get<Routine[]>(`/api/bots/${bot.id}/routines`)).body[0]!;
    assert.deepEqual([latest.count, latest.lastStatus], [1, "succeeded"]);
    const history = (await web.get<RoutineHistoryPage>(`/api/bots/${bot.id}/routines/history`))
      .body;
    assert.equal(history.items.length, 1);
    const [entry] = history.items;
    assert.deepEqual(
      [entry!.routineId, entry!.status, entry!.fireId, entry!.messageId, entry!.replyIds],
      [routine.id, "succeeded", fireId, instruction!.id, [answer!.id]],
    );
    assert.equal(entry!.startedAt, latest.lastAt);
    assert.ok(entry!.endedAt! >= entry!.startedAt!);

    runner.kill();
    await until(() => deps!.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
