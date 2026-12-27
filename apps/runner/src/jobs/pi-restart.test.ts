import assert from "node:assert/strict";
// 只启动本用例的 Runner 子进程，以真实进程退出验证恢复。
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, readdir, readFile, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { JobEvent } from "@minibot/protocol";
import { checkpointFiles } from "./durable-files.ts";

const token = "this-token-must-stay-in-memory";
const computerText = "私密电脑帧和窗口";
const computerImage = "Y29tcHV0ZXItc2NyZWVuc2hvdA==";

// 每次都启动新的进程。工具的副作用、会话记录、已经发出的事件和 Pi 的检查点分别记录，便于独立核对。
const childScript = `
  const { appendFileSync, existsSync, readFileSync } = await import("node:fs");
  const { startAgent } = await import(process.argv[1]);
  const { openSession } = await import(process.argv[2]);
  const [serverUrl, home, name, replay] = process.argv.slice(3);
  const events = home + "/events";
  const agent = startAgent({
    serverUrl, jobId:"job", token:${JSON.stringify(token)},
    durableDir:home + "/durable",
    priorEvents:existsSync(events) ? readFileSync(events,"utf8").trim().split("\\n").map(JSON.parse) : [],
    model:{provider:"faux", id:"m", api:"faux", contextWindow:100000},
    session:await openSession("bot","chat"),
    systemPrompt:"测试任务", prompt:"登记一次",
    tools:name==="fetch_content"?[]:[{name, description:"登记", parameters:{type:"object"},
      ...(replay && {policy:{execution:"sequential", replay, visibility:name === "browser" ? "private" : "public"}}),
      async execute(_args, _signal, id) {
        const actions = home + "/actions";
        const recorded = existsSync(actions) ? readFileSync(actions, "utf8") : "";
        if (!recorded.includes(id + "\\n")) appendFileSync(actions, id + "\\n");
        appendFileSync(home + "/executions", id + "\\n");
        if (process.env.CRASH === "tool") process.kill(process.pid, "SIGKILL");
        if (name === "computer") return {text:${JSON.stringify(computerText)}, images:[{mime:"image/png",data:${JSON.stringify(computerImage)} }]};
        if (name === "browser") return {text:"私密工具返回", images:[{mime:"image/png",data:"cHJpdmF0ZS1zY3JlZW5zaG90"}]};
        return "登记完成";
      }
    }],
    onEvent(event) {
      appendFileSync(events,JSON.stringify(event)+"\\n");
      if (process.env.CRASH === "model" && event.kind === "delta") process.kill(process.pid,"SIGKILL");
      if (process.env.CRASH === "after-result" && event.kind === "tool_end") process.kill(process.pid,"SIGKILL");
    }
  });
  const result = await agent.done;
  if (process.env.CRASH === "tampered") {
    if (result.status === "failed" && result.error === "无法验证任务检查点，任务已停止") process.exit(0);
    throw new Error("篡改检查点后没有安全退出");
  }
  if (result.status !== "succeeded") throw new Error(JSON.stringify(result));
`;

const scenarios = [
  { crash: "model", name: "register", replay: "" },
  { crash: "tool", name: "register", replay: "" },
  { crash: "tool", name: "register", replay: "verify" },
  { crash: "tool", name: "register", replay: "safe" },
  { crash: "model", name: "browser", replay: "never" },
  { crash: "tool", name: "browser", replay: "never" },
  { crash: "model", name: "computer", replay: "never" },
  { crash: "after-result", name: "computer", replay: "never" },
  { crash: "after-result", name: "fetch_content", replay: "never" },
];

for (const { crash, name, replay } of scenarios) {
  test(
    `Pi Durable 恢复 ${name} 在${crash === "model" ? "回复中" : crash === "tool" ? "工具执行中" : "结果已提交时"}的异常退出（${replay || "默认策略"}）`,
    { timeout: 45_000 },
    async (t) => {
      const home = await mkdtemp(join(tmpdir(), "minibot-restart-"));
      t.after(() => rm(home, { force: true, recursive: true }));
      const requests: string[] = [];
      let fetches = 0;
      const server = createServer((req, res) => {
        let data = "";
        req.on("data", (chunk) => (data += chunk));
        req.on("end", () => {
          if (req.url === "/api/runner/web") {
            fetches++;
            res.writeHead(200, { "content-type": "application/json" });
            return res.end(
              JSON.stringify({
                kind: "results",
                results: [
                  [
                    {
                      url: "https://example.org/",
                      title: "网页",
                      text: "x".repeat(1325) + "第二段标记",
                    },
                  ],
                ],
              }),
            );
          }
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
              toolName: name,
            });
            const args =
              name === "fetch_content"
                ? { url: "https://example.org/" }
                : name === "browser"
                  ? { url: "https://private.invalid/window" }
                  : name === "computer"
                    ? { window: "私密窗口标记" }
                    : {};
            write({ type: "toolcall_delta", contentIndex: 0, delta: JSON.stringify(args) });
            write({ type: "toolcall_end", contentIndex: 0 });
            write({ type: "done", reason: "toolUse", usage });
          } else if (name === "fetch_content" && requests.length === 2) {
            const responseId = /responseId (web_[a-f0-9]{32})/.exec(data)?.[1];
            write({
              type: "toolcall_start",
              id: "fetch-2",
              toolName: "get_search_content",
              contentIndex: 0,
            });
            write({
              type: "toolcall_delta",
              contentIndex: 0,
              delta: JSON.stringify({ responseId, offset: 1000, limit: 500 }),
            });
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
            name,
            replay,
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
      if (name === "browser") {
        const legacyDir = join(home, "durable");
        const durable = join(legacyDir, "sealed-v1");
        const files = (await readdir(durable)).filter((file) => file.endsWith(".jsonl"));
        assert.ok(files.includes("main.jsonl"));
        assert.ok(files.some((file) => file.startsWith("task-")));
        for (const file of files)
          assert.doesNotMatch(
            await readFile(join(durable, file), "utf8"),
            /private\.invalid|私密工具返回|cHJpdmF0ZS1zY3JlZW5zaG90|this-token-must-stay-in-memory/,
          );
        if (crash === "tool") {
          // 用同一份 Pi 记录模拟旧版明文目录，验证尚未完成的工具也能迁移后恢复。
          const checkpoint = await checkpointFiles(legacyDir, token, "job", true);
          for (const file of files)
            await writeFile(join(legacyDir, file), await checkpoint.read(join(durable, file)));
          await rm(durable, { recursive: true });
        }
      }
      if (name === "computer") {
        const root = join(home, "durable");
        const checkpoint = await checkpointFiles(root, token, "job", true);
        const files = (await readdir(checkpoint.directory)).filter((file) =>
          file.endsWith(".jsonl"),
        );
        const originals = new Map<string, string>();
        for (const file of files) {
          const plaintext = Buffer.from(
            await checkpoint.read(join(checkpoint.directory, file)),
          ).toString();
          assert.doesNotMatch(plaintext, new RegExp(computerText + "|" + computerImage));
          originals.set(file, plaintext);
        }
        if (crash === "model") {
          assert.match(requests.at(-1)!, new RegExp(computerImage));
          // 旧版可能把截图随工具结果写入检查点。遇到这样的记录，恢复也只能使用安全投影。
          let seeded = false;
          for (const [file, plaintext] of originals) {
            const legacy =
              plaintext
                .trim()
                .split("\n")
                .map((line) =>
                  JSON.stringify(
                    JSON.parse(line, (_key, value) => {
                      if (value?.role === "toolResult" && value.toolName === "computer") {
                        seeded = true;
                        value.content = [
                          { type: "image", data: computerImage, mimeType: "image/png" },
                        ];
                      }
                      return value;
                    }),
                  ),
                )
                .join("\n") + "\n";
            await writeFile(join(root, file), legacy);
          }
          assert.equal(seeded, true);
          await rm(checkpoint.directory, { recursive: true });
        }
      }
      assert.deepEqual(await run("resume"), [0, null]);
      // 回复已提交、还没确认时再开一次也不能增加模型请求、工具或网页事件。
      const count = requests.length;
      assert.deepEqual(await run("reopen"), [0, null]);
      assert.equal(requests.length, count);
      if (name === "fetch_content") {
        assert.equal(count, 3);
        assert.equal(fetches, 1);
        assert.doesNotMatch(requests[1]!, /第二段标记/);
        assert.match(requests[2]!, /第二段标记/);
        return;
      }
      assert.equal(count, crash === "model" ? 3 : 2);
      assert.equal(await readFile(join(home, "actions"), "utf8"), "register-1\n");
      assert.equal(
        await readFile(join(home, "executions"), "utf8"),
        "register-1\n".repeat(replay === "safe" ? 2 : 1),
      );
      const session = await readFile(join(home, "bots/bot/sessions/chat.jsonl"), "utf8");
      const messages = session
        .trim()
        .split("\n")
        .map((row) => JSON.parse(row).message);
      assert.deepEqual(
        messages.map((message) => message.role),
        ["user", "assistant", "toolResult", "assistant"],
      );
      assert.equal(messages[2].isError, crash === "tool" && replay !== "safe");
      assert.doesNotMatch(requests.at(-1)!, /未完成/);
      assert.equal(requests.at(-1)!.split("登记一次").length, 2);
      const outbox = await readFile(join(home, "events"), "utf8");
      const events: JobEvent[] = outbox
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
        if (name === "browser") {
          assert.match(requests.at(-1)!, /私密工具返回/);
          assert.match(requests.at(-1)!, /cHJpdmF0ZS1zY3JlZW5zaG90/);
        } else if (name === "register") assert.match(requests.at(-1)!, /登记完成/);
        assert.ok(events.some((e) => e.kind === "text" && !e.text));
      }
      if (name === "browser") {
        await assert.rejects(readFile(join(home, "durable", "main.jsonl")), { code: "ENOENT" });
        assert.doesNotMatch(
          session + outbox,
          /private\.invalid|私密工具返回|cHJpdmF0ZS1zY3JlZW5zaG90/,
        );
        const checkpoint = join(home, "durable", "sealed-v1", "main.jsonl");
        const bytes = await readFile(checkpoint);
        bytes[0] = bytes[0] === 0x41 ? 0x42 : 0x41;
        await writeFile(checkpoint, bytes);
        assert.deepEqual(await run("tampered"), [0, null]);
        assert.equal(requests.length, count);
      }
      if (name === "computer") {
        const privateData = new RegExp(computerText + "|" + computerImage);
        assert.doesNotMatch(requests.at(-1)!, privateData);
        assert.doesNotMatch(session + outbox, privateData);
        assert.match(requests.at(-1)!, /获取新的结果需要重新请求授权/);
      }
    },
  );
}
