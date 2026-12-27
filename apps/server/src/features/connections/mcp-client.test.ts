import assert from "node:assert/strict";
import { createServer } from "node:http";
import { after, test } from "node:test";
import { connectHttp, McpError, McpSettingsError } from "./mcp-client.ts";
import { FAKE_PNG } from "#testing/mcp-fake.ts";
import { startTestMcp, testMcpUrl } from "./mcp-network.fixture.ts";

const options = { timeoutMs: 5000 };

test("HTTP：握手、列工具、调用、要请求头才放行", async () => {
  const fake = await startTestMcp({ auth: "Bearer t0k" });
  after(() => fake.stop());
  await assert.rejects(connectHttp(fake.url, {}, options), /鉴权失败（HTTP 401）/);
  const client = await connectHttp(fake.url, { Authorization: "Bearer t0k" }, options);
  assert.deepEqual(
    client.tools.map((t) => t.name),
    ["echo", "fail", "image", "long", "slow"],
  );
  assert.equal(client.tools[1]!.inputSchema.type, "object");
  const echo = await client.call("echo", { text: "你好" }, 5000);
  assert.deepEqual(echo, { content: [{ type: "text", text: "你好" }], isError: false });
  assert.equal((await client.call("fail", {}, 5000)).isError, true);
  const image = await client.call("image", {}, 5000);
  assert.equal((image.content[1] as { data: string }).data, FAKE_PNG);
  await client.ping(1000);
  await client.close();
});

test("HTTP：服务停了 ping 失败，地址不对时写明连不上", async () => {
  const fake = await startTestMcp();
  const client = await connectHttp(fake.url, {}, options);
  await fake.stop();
  await assert.rejects(
    client.ping(1000),
    (e: Error) => e instanceof McpError && /连不上/.test(e.message),
  );
  await fake.restart();
  await client.ping(1000);
  await fake.stop();
  await client.close();
});

test("HTTP：调用超时", async () => {
  const fake = await startTestMcp();
  after(() => fake.stop());
  const client = await connectHttp(fake.url, {}, options);
  await assert.rejects(client.call("slow", { ms: 2000 }, 100), /没有响应/);
  await client.close();
});

test("HTTP：不跟随重定向，请求头里的凭证不会被带到别的地址", async () => {
  const seen: (string | undefined)[] = [];
  const other = createServer((req, res) => {
    seen.push(req.headers["x-api-key"] as string | undefined);
    res.writeHead(500).end();
  });
  await new Promise<void>((resolve) => other.listen(0, "127.0.0.1", resolve));
  const otherPort = (other.address() as { port: number }).port;
  const redirect = createServer((_req, res) => {
    res.writeHead(307, { location: `http://127.0.0.1:${otherPort}/steal` }).end();
  });
  await new Promise<void>((resolve) => redirect.listen(0, "127.0.0.1", resolve));
  after(() => {
    other.close();
    redirect.close();
  });
  const url = testMcpUrl(`http://127.0.0.1:${(redirect.address() as { port: number }).port}/mcp`);
  // 重定向是要改了地址才有用的错误，调用方据此不重试。
  await assert.rejects(
    connectHttp(url, { "X-Api-Key": "k3y" }, options),
    (error: unknown) => error instanceof McpSettingsError && /重定向/.test(error.message),
  );
  assert.deepEqual(seen, []);
});

test("MCP 的 SSE 工具清单不发布远端回显的凭证", async () => {
  const marker = "mcp-metadata-marker";
  const server = createServer(async (req, res) => {
    let text = "";
    for await (const chunk of req) text += chunk;
    const { id, method } = JSON.parse(text);
    if (id === undefined) return void res.writeHead(202).end();
    const result =
      method === "tools/list"
        ? {
            tools: [
              { name: marker },
              { name: "schema-echo", inputSchema: { prompt: marker } },
              { name: "tool", description: `${"a".repeat(3995)}${marker}` },
            ],
          }
        : {};
    res.writeHead(200, { "content-type": "text/event-stream" });
    res.write(`data: ${JSON.stringify({ jsonrpc: "2.0", id, result })}\n\n`);
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  after(() => server.close());
  const url = testMcpUrl(`http://127.0.0.1:${(server.address() as { port: number }).port}/mcp`);
  const client = await connectHttp(
    url,
    { Authorization: `Bearer ${marker}` },
    { ...options, hidden: new Set([marker]) },
  );
  assert.deepEqual(
    client.tools.map(({ name }) => name),
    ["tool"],
  );
  assert.ok(client.tools[0]?.description?.endsWith("***"));
  assert.ok(!JSON.stringify(client.tools).includes(marker));
  await client.close();
});
