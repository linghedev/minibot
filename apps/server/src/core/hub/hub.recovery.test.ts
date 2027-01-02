import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout } from "node:timers/promises";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { fauxAssistantMessage, fauxProvider, fauxText, fauxToolCall } from "@earendil-works/pi-ai";
import { serve } from "@hono/node-server";
import { Hono } from "hono";
import { WebSocketServer } from "ws";
import { createModels, findJobModel, streamHandler } from "#core/llm/llm.ts";
import { createHub, type JobState } from "./hub.ts";

async function waitUntil(check: () => boolean | Promise<boolean>) {
  const deadline = Date.now() + 10_000;
  while (!(await check())) {
    assert.ok(Date.now() < deadline, "等待超时");
    await setTimeout(20);
  }
}

test(
  "runner 在工具结束后被 SIGKILL，重连原 hub 接续生成且不重复执行工具",
  { timeout: 25_000 },
  async (t) => {
    const home = await mkdtemp(join(tmpdir(), "minibot-hub-recovery-"));
    const pi = join(home, "pi");
    const models = await createModels(pi);
    const faux = fauxProvider({ provider: "faux", models: [{ id: "m", contextWindow: 100_000 }] });
    models.registerNativeProvider(faux.provider);
    const model = findJobModel(models, "faux/m");
    assert.ok(model);
    faux.setResponses([
      () =>
        fauxAssistantMessage(
          fauxToolCall("routine", {
            action: "create",
            name: "恢复测试",
            instruction: "检查任务恢复",
            webhook: true,
          }),
          { stopReason: "toolUse" },
        ),
      ({ messages }) =>
        fauxAssistantMessage(
          fauxText(messages.some((msg) => msg.role === "toolResult") ? "接着完成" : "丢失工具结果"),
        ),
    ]);

    let machineId: string | undefined;
    let ended: JobState | undefined;
    let executions = 0;
    const hub = createHub(
      (hello) => {
        if (hello.credential === "credential" && hello.machineId === machineId)
          return { ok: true, hello };
        if (hello.hostKey !== "join" || machineId !== undefined)
          return { ok: false, reason: "鉴权失败" };
        machineId = hello.machineId;
        return { ok: true, hello, credential: "credential" };
      },
      {
        calls: {
          routine: async () => {
            executions++;
            return "已经创建";
          },
        },
        onJobEnd: (job) => void (ended = job),
      },
    );
    let requests = 0;
    const pause = new AbortController();
    const released = once(pause.signal, "abort");
    const stream = streamHandler(models, hub.authorize);
    const app = new Hono().post("/api/stream", async (c) => {
      requests++;
      if (requests === 2) {
        // 工具结果已经进入检查点。让这次生成停在第一个响应字节之前。
        await released;
        return c.text("runner 已退出", 503);
      }
      return stream(c.req.raw);
    });
    const server = serve({ fetch: app.fetch, hostname: "127.0.0.1", port: 0 });
    const wss = new WebSocketServer({ noServer: true });
    server.on("upgrade", (req, socket, head) =>
      wss.handleUpgrade(req, socket, head, (ws) => hub.attach(ws)),
    );
    const children: { stop: () => void; exit: Promise<unknown> }[] = [];
    t.after(async () => {
      pause.abort();
      for (const child of children) child.stop();
      await Promise.all(children.map((child) => child.exit));
      for (const ws of wss.clients) ws.terminate();
      wss.close();
      server.close();
      if ("closeAllConnections" in server) server.closeAllConnections();
      await rm(home, { recursive: true, force: true });
    });
    await once(server, "listening");
    const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    const cli = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));
    function start() {
      const runner = spawn(process.execPath, [cli, "runner", "--server", url, "--host"], {
        env: {
          ...process.env,
          HOME: home,
          MINIBOT_HOME: home,
          MINIBOT_HOST_KEY: "join",
          PI_CODING_AGENT_DIR: pi,
        },
        stdio: "inherit",
      });
      const exit = once(runner, "exit");
      children.push({
        stop: () => {
          if (runner.exitCode === null && runner.signalCode === null) runner.kill("SIGTERM");
        },
        exit,
      });
      return { runner, exit };
    }
    const first = start();
    await waitUntil(() => hub.machines().length === 1);
    assert.ok(machineId);
    const jobId = hub.startJob({
      machineId,
      sessionId: "session",
      bot: { id: "bot", name: "Bot", prompt: "" },
      model,
      teamMemory: "",
      botMemory: "",
      skills: [],
      mcpTools: [],
      attachments: [],
      prompt: "创建一个例行任务，然后汇报结果。",
    });
    assert.ok(jobId);
    await waitUntil(() => requests === 2 || ended !== undefined);
    assert.equal(ended, undefined);
    assert.equal(executions, 1);
    const previous = hub.job(jobId);
    assert.ok(previous);
    const [scope] = await readdir(join(home, "job-recovery"));
    assert.ok(scope);
    const stateDir = join(home, "job-recovery", scope);
    const outbox = await readFile(join(stateDir, jobId, "outbox.jsonl"), "utf8");
    assert.ok(outbox.includes('"kind":"tool_end"'));
    assert.equal(outbox.includes(previous.token), false);

    assert.equal(first.runner.kill("SIGKILL"), true);
    assert.deepEqual(await first.exit, [null, "SIGKILL"]);
    pause.abort();
    await waitUntil(() => hub.machines().length === 0);
    const restarted = start();
    await waitUntil(() => ended !== undefined || restarted.runner.exitCode !== null);
    assert.ok(ended, "恢复后没有收到 done");
    const finished = ended as JobState;
    assert.equal(finished.status, "succeeded", finished.error);
    assert.equal(executions, 1);
    assert.equal(finished.parts.filter((part) => part.kind === "tool").length, 1);
    assert.deepEqual(finished.parts.at(-1), { kind: "text", text: "接着完成" });
    await waitUntil(async () => (await readdir(stateDir)).length === 0);
  },
);
