import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { JobEvent } from "@minibot/protocol";

// 每次都启动新的进程。工具的副作用、会话记录、已经发出的事件和 Pi 的检查点分别记录，便于独立核对。
const childScript = `
  const { appendFileSync, existsSync, readFileSync } = await import("node:fs");
  const { startAgent } = await import(process.argv[1]);
  const { openSession } = await import(process.argv[2]);
  const [serverUrl, home] = process.argv.slice(3);
  const events = home + "/events";
  const agent = startAgent({
    serverUrl, jobId:"job", token:"this-token-must-stay-in-memory",
    durableDir:home + "/durable",
    priorEvents:existsSync(events) ? readFileSync(events,"utf8").trim().split("\\n").map(JSON.parse) : [],
    model:{provider:"faux", id:"m", api:"faux", contextWindow:100000},
    session:await openSession("bot","chat"),
    systemPrompt:"测试任务", prompt:"登记一次",
    tools:[{name:"register", description:"登记", parameters:{type:"object",properties:{}},
      async execute() {
        appendFileSync(home + "/actions", "1");
        if (process.env.CRASH === "tool") process.kill(process.pid, "SIGKILL");
        return "登记完成";
      }
    }],
    onEvent(event) {
      appendFileSync(events,JSON.stringify(event)+"\\n");
      if (process.env.CRASH === "model" && event.kind === "delta") process.kill(process.pid,"SIGKILL");
    }
  });
  const result = await agent.done;
  if (result.status !== "succeeded") throw new Error(JSON.stringify(result));
`;

for (const crash of ["model", "tool"]) {
  test(
    `Pi Durable 在${crash === "model" ? "回复中" : "工具执行中"}异常退出后恢复，同一任务不会再次登记`,
    { timeout: 45_000 },
    async (t) => {
      const home = await mkdtemp(join(tmpdir(), "minibot-restart-"));
      t.after(() => rm(home, { force: true, recursive: true }));
      const requests: string[] = [];
      const server = createServer((req, res) => {
        let data = "";
        req.on("data", (chunk) => (data += chunk));
        req.on("end", () => {
          requests.push(data);
          const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
          res.writeHead(200, { "content-type": "text/event-stream" });
          const write = (event: object) => res.write(`data: ${JSON.stringify(event)}\n\n`);
          write({ type: "start" });
          if (requests.length === 1) {
            write({
              type: "toolcall_start",
              contentIndex: 0,
              id: "register-1",
              toolName: "register",
            });
            write({ type: "toolcall_delta", contentIndex: 0, delta: "{}" });
            write({ type: "toolcall_end", contentIndex: 0 });
            write({ type: "done", reason: "toolUse", usage });
          } else {
            write({ type: "text_start", contentIndex: 0 });
            if (crash === "model" && requests.length === 2) {
              write({ type: "text_delta", contentIndex: 0, delta: "未完成" });
              return;
            }
            write({ type: "text_delta", contentIndex: 0, delta: "已核对" });
            write({ type: "text_end", contentIndex: 0 });
            write({ type: "done", reason: "stop", usage });
          }
          res.end();
        });
      });
      server.listen(0, "127.0.0.1");
      await once(server, "listening");
      t.after(() => {
        server.closeAllConnections();
        server.close();
      });
      const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      async function run(stage: string) {
        const child = spawn(
          process.execPath,
          [
            "--input-type=module",
            "--eval",
            childScript,
            new URL("./pi.ts", import.meta.url).href,
            new URL("./sessions.ts", import.meta.url).href,
            url,
            home,
          ],
          {
            env: {
              ...process.env,
              MINIBOT_HOME: home,
              HOME: home,
              PI_CODING_AGENT_DIR: join(home, "pi"),
              CRASH: stage,
            },
            stdio: ["ignore", "ignore", "inherit"],
          },
        );
        const exited = once(child, "exit");
        t.after(async () => {
          child.kill("SIGKILL");
          await exited;
        });
        return exited;
      }
      assert.deepEqual(await run(crash), [null, "SIGKILL"]);
      assert.deepEqual(await run("resume"), [0, null]);
      // 回复已提交、还没确认时再开一次也不能增加模型请求、工具或网页事件。
      const count = requests.length;
      assert.deepEqual(await run("reopen"), [0, null]);
      assert.equal(requests.length, count);
      assert.equal(count, crash === "model" ? 3 : 2);
      assert.equal(await readFile(join(home, "actions"), "utf8"), "1");
      const messages = (await readFile(join(home, "bots/bot/sessions/chat.jsonl"), "utf8"))
        .trim()
        .split("\n")
        .map((row) => JSON.parse(row).message);
      assert.deepEqual(
        messages.map((message) => message.role),
        ["user", "assistant", "toolResult", "assistant"],
      );
      assert.equal(messages[2].isError, crash === "tool");
      assert.doesNotMatch(requests.at(-1)!, /未完成/);
      assert.equal(requests.at(-1)!.split("登记一次").length, 2);
      const events: JobEvent[] = (await readFile(join(home, "events"), "utf8"))
        .trim()
        .split("\n")
        .map((row) => JSON.parse(row));
      assert.equal(events.filter((e) => e.kind === "tool_start").length, 1);
      assert.equal(events.filter((e) => e.kind === "tool_end").length, 1);
      assert.deepEqual(
        events.filter((e) => e.kind === "text" && e.text),
        [{ kind: "text", text: "已核对" }],
      );
      if (crash === "model") {
        assert.match(requests.at(-1)!, /登记完成/);
        assert.ok(events.some((e) => e.kind === "text" && !e.text));
      }
    },
  );
}
