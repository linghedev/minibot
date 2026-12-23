import assert from "node:assert/strict";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { after, test } from "node:test";
import type { JobModel } from "@minibot/protocol";
import { startAgent } from "./pi.ts";
import type { Msg, Session } from "./sessions.ts";

// 假的 `/api/stream`：记下每次请求的 `options`，回一段固定的文字。
const requests: Record<string, unknown>[] = [];
const server = createServer((req, res) => {
  let body = "";
  req.on("data", (chunk) => (body += chunk));
  req.on("end", () => {
    requests.push((JSON.parse(body) as { options: Record<string, unknown> }).options);
    const usage = { input: 1, output: 1, cacheRead: 0, cacheWrite: 0, totalTokens: 2 };
    res.writeHead(200, { "content-type": "text/event-stream" });
    for (const event of [
      { type: "start" },
      { type: "text_start", contentIndex: 0 },
      { type: "text_delta", contentIndex: 0, delta: "好" },
      { type: "text_end", contentIndex: 0 },
      { type: "done", reason: "stop", usage },
    ])
      res.write(`data: ${JSON.stringify(event)}\n\n`);
    res.end();
  });
});
await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
after(() => server.close());
const serverUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

function session(messages: Msg[] = []): Session {
  return {
    messages,
    append: async () => {},
    compact: async (summary) => ({ role: "user", content: summary, timestamp: 0 }) as Msg,
  };
}

const model = (contextWindow: number): JobModel => ({
  provider: "faux",
  id: "m",
  api: "faux",
  contextWindow,
  reasoning: true,
});

async function run(thinking: "high" | undefined, contextWindow = 100_000, history: Msg[] = []) {
  requests.length = 0;
  const agent = startAgent({
    serverUrl,
    token: "t",
    model: model(contextWindow),
    ...(thinking && { thinking }),
    systemPrompt: "",
    session: session(history),
    tools: [],
    prompt: "hi",
    onEvent: () => {},
  });
  assert.equal((await agent.done).status, "succeeded");
  return [...requests];
}

test("thinking 作为模型请求的 reasoning 发出去；不写时不带", async () => {
  const [high] = await run("high");
  assert.equal(high?.reasoning, "high");
  const [off] = await run(undefined);
  assert.equal(off?.reasoning, undefined);
});

test("压缩上下文的那次请求不带 reasoning，主任务的照旧带", async () => {
  const long = "很长的一段输出".repeat(60);
  const history = [1, 2, 3].map(
    (i) => ({ role: "user", content: `${i} ${long}`, timestamp: i }) as Msg,
  );
  const sent = await run("high", 400, history);
  assert.equal(sent.length, 2);
  assert.equal(sent[0]!.reasoning, undefined);
  assert.equal(sent[1]!.reasoning, "high");
});
