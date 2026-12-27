// 附件（D7）的端到端验证：真实的 runner 进程连上 server，成员经 HTTP 上传文件、随消息发出，runner 下载到机器上，
// 模型（pi 的 faux 模型，不需要网络和凭证）在提示里看到路径、用 read 读到内容；支持图片的模型同时收到图片；执行中插话带的附件也下载并写明路径。
import assert from "node:assert/strict";
import { type ChildProcess, spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { readFile, realpath } from "node:fs/promises";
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
import type { Bot, FileRef, Message, MessagePage } from "@minibot/protocol/api";
import { serve } from "@hono/node-server";
import { WebSocketServer } from "ws";
import { createModels } from "#core/llm/llm.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { TEST_HOST_KEY, skipWorkspaceFiles } from "#testing/runner.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";

const home = mkdtempSync(join(tmpdir(), "minibot-attach-e2e-"));
const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 7, 7, 7]);

const textOf = (m: PiMessage) =>
  typeof m.content === "string"
    ? m.content
    : m.content.map((c) => ("text" in c ? c.text : "")).join("");
const imagesIn = (m: PiMessage) =>
  typeof m.content === "string" ? 0 : m.content.filter((c) => c.type === "image").length;

// 收到带附件的消息：读第一个附件；读完回答内容和看到了几张图。说「等一下」时先睡一会儿，等插话进来后复述插话里的附件路径。
function respond(messages: PiMessage[]): AssistantMessage {
  const last = messages.at(-1)!;
  if (last.role === "user") {
    const text = textOf(last);
    if (text.includes("【插话】")) {
      const path = /^- (\/\S+)（/m.exec(text)?.[1];
      return fauxAssistantMessage(fauxText(`插话里的附件在 ${path}`));
    }
    if (text.includes("等一下"))
      return fauxAssistantMessage(fauxToolCall("bash", { command: "exec sleep 2" }), {
        stopReason: "toolUse",
      });
    const path = /^- (\/\S+\.log)（/m.exec(text)?.[1];
    if (path)
      return fauxAssistantMessage(fauxToolCall("read", { path }), { stopReason: "toolUse" });
    return fauxAssistantMessage(fauxText("没有附件"));
  }
  const user = messages.findLast((m) => m.role === "user")!;
  return fauxAssistantMessage(
    fauxText(`读到：${textOf(last).trim()}；看到 ${imagesIn(user)} 张图`),
  );
}

async function until(check: () => boolean | Promise<boolean>, ms = 15_000) {
  const end = Date.now() + ms;
  while (!(await check())) {
    if (Date.now() > end) throw new Error("等待超时");
    await new Promise((r) => setTimeout(r, 50));
  }
}

describe("附件的端到端流程", { skip: skipWithoutDatabase || skipWorkspaceFiles }, () => {
  const t = useTestDatabase();
  let runner: ChildProcess | undefined;
  let closeServer: (() => void) | undefined;

  after(() => {
    runner?.kill();
    closeServer?.();
  });

  test("上传 → 随消息发出 → runner 下载 → 模型读到文件、看到图片；插话带的附件也拿到", async () => {
    const models = await createModels(join(home, "pi"));
    const faux = fauxProvider({
      provider: "faux",
      models: [
        { id: "text", contextWindow: 100_000 },
        { id: "vision", contextWindow: 100_000, input: ["text", "image"] },
      ],
    });
    models.registerNativeProvider(faux.provider);
    faux.setResponses(Array.from({ length: 30 }, () => (context) => respond(context.messages)));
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

    let cookie = "";
    const call = async <T>(method: string, path: string, body?: BodyInit, type?: string) => {
      const headers: Record<string, string> = { cookie };
      if (type) headers["content-type"] = type;
      const res = await app.request(path, { method, body: body ?? null, headers });
      cookie = res.headers.getSetCookie()[0]?.split(";")[0] ?? cookie;
      return (await res.json()) as T;
    };
    const post = <T>(path: string, body: unknown) =>
      call<T>("POST", path, JSON.stringify(body), "application/json");
    const upload = async (name: string, body: BodyInit) => {
      const res = await app.request("/api/uploads", {
        method: "POST",
        body,
        headers: { cookie, "x-file-name": encodeURIComponent(name) },
      });
      return (await res.json()) as FileRef;
    };

    await post("/api/setup", {
      name: "老板",
      email: "boss@example.com",
      password: "correct horse",
    });
    await call(
      "PATCH",
      "/api/settings",
      JSON.stringify({ defaultModel: "faux/vision" }),
      "application/json",
    );
    const [bot] = await call<Bot[]>("GET", "/api/bots");
    const latest = async () =>
      (await call<MessagePage>("GET", `/api/chats/${bot!.chatId}/messages`)).messages.findLast(
        (m) => m.author.kind === "bot",
      )!;
    const finished = async () => {
      await until(async () => (await latest()).run?.status === "succeeded");
      await deps.runs.settled();
      return latest();
    };

    // 日志和截图一起发：模型读到日志，图片作为图片内容交给了支持图片的模型。
    const log = await upload("nginx-error.log", "upstream timed out (110)");
    const shot = await upload("截图.png", PNG);
    const sent = await post<Message>(`/api/chats/${bot!.chatId}/messages`, {
      text: "看看这个日志里有什么报错",
      attachments: [log.id, shot.id],
    });
    const reply = await finished();
    assert.deepEqual(reply.parts.at(-1), {
      kind: "text",
      text: "读到：upstream timed out (110)；看到 1 张图",
    });
    const dir = join(home, "bots", bot!.id, "workspace-resources", "attachments", sent.id);
    assert.equal(
      await readFile(join(dir, log.id, "nginx-error.log"), "utf8"),
      "upstream timed out (110)",
    );
    assert.deepEqual(await readFile(join(dir, shot.id, "截图.png")), PNG);

    // 执行中插话带一个附件：runner 下载后在插话后面写明路径。
    await post(`/api/chats/${bot!.chatId}/messages`, { text: "等一下" });
    await until(() => deps.hub.running().length === 1);
    const extra = await upload("extra.txt", "more");
    const steer = await post<Message>(`/api/chats/${bot!.chatId}/messages`, {
      text: "还有这个",
      attachments: [extra.id],
    });
    const steered = await finished();
    const path = join(
      home,
      "bots",
      bot!.id,
      "workspace-resources",
      "attachments",
      steer.id,
      extra.id,
      "extra.txt",
    );
    assert.deepEqual(steered.parts.at(-1), {
      kind: "text",
      text: `插话里的附件在 ${await realpath(path)}`,
    });
    assert.equal(await readFile(path, "utf8"), "more");

    runner.kill();
    await until(() => deps.hub.machines().length === 0);
    await deps.persist.settled();
  });
});
