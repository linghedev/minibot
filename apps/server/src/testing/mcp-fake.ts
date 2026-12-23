/**
 * 只给测试用的假 MCP 服务，正式代码不引用。`startFakeHttpMcp` 在本进程里起一个 Streamable HTTP 的服务
 * （响应用 JSON，带 `Mcp-Session-Id`），可以要求某个 `Authorization` 才放行，可以停掉再在同一个端口上起来（测断开重连）。
 *
 * 提供的工具：`echo`（原样返回 `text`）、`fail`（报告出错）、`image`（返回一张 1×1 的 PNG）、`long`（返回 15 万个字符）、
 * `slow`（等 `ms` 毫秒再返回）。
 */
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/** 1×1 的透明 PNG（base64），`image` 工具返回它。 */
export const FAKE_PNG =
  "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=";

const TOOLS = [
  {
    name: "echo",
    description: "原样返回 text",
    inputSchema: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
  },
  { name: "fail", description: "总是报告出错", inputSchema: { type: "object" } },
  { name: "image", description: "返回一张图片", inputSchema: { type: "object" } },
  { name: "long", description: "返回 15 万个字符", inputSchema: { type: "object" } },
  {
    name: "slow",
    description: "等一会儿再返回",
    inputSchema: { type: "object", properties: { ms: { type: "number" } } },
  },
];

const text = (t: string) => ({ type: "text", text: t });

type Rpc = { id?: unknown; method?: unknown; params?: Record<string, unknown> };

// 处理一条 JSON-RPC 请求，通知返回 `undefined`。
async function handle(message: Rpc): Promise<object | undefined> {
  if (message.id === undefined) return undefined;
  const reply = (result: object) => ({ jsonrpc: "2.0", id: message.id, result });
  if (message.method === "initialize")
    return reply({
      protocolVersion: "2025-06-18",
      capabilities: { tools: {} },
      serverInfo: { name: "fake", version: "1" },
    });
  if (message.method === "ping") return reply({});
  if (message.method === "tools/list") return reply({ tools: TOOLS });
  if (message.method === "tools/call") {
    const name = message.params?.name;
    const args = (message.params?.arguments ?? {}) as Record<string, unknown>;
    if (name === "echo") return reply({ content: [text(String(args.text))] });
    if (name === "fail") return reply({ content: [text("出错了：参数不对")], isError: true });
    if (name === "image")
      return reply({
        content: [text("截图如下"), { type: "image", data: FAKE_PNG, mimeType: "image/png" }],
      });
    if (name === "long") return reply({ content: [text("x".repeat(150_000))] });
    if (name === "slow") {
      await new Promise((r) => setTimeout(r, Number(args.ms ?? 0)));
      return reply({ content: [text("好了")] });
    }
    return { jsonrpc: "2.0", id: message.id, error: { code: -32602, message: `没有工具 ${name}` } };
  }
  return { jsonrpc: "2.0", id: message.id, error: { code: -32601, message: "Method not found" } };
}

/** `startFakeHttpMcp` 的结果。 */
export type FakeHttpMcp = {
  url: string;
  /** 收到的请求里 `Authorization` 头的值（按先后）。 */
  authorizations: (string | undefined)[];
  /** 停掉服务（断开全部连接），端口留着可以用 `restart` 再起来。 */
  stop(): Promise<void>;
  /** 在原来的端口上再起来。 */
  restart(): Promise<void>;
};

/**
 * 起一个 Streamable HTTP 的假 MCP 服务，监听 127.0.0.1 上一个空闲的端口。
 * @param options.auth 要求请求头 `Authorization` 等于它，不等时回 401
 * @param options.port 指定端口（手工验证时用）
 */
export async function startFakeHttpMcp(
  options: { auth?: string; port?: number } = {},
): Promise<FakeHttpMcp> {
  const authorizations: (string | undefined)[] = [];
  let server: Server;
  let port = options.port ?? 0;
  const listen = () =>
    new Promise<void>((resolve) => {
      server = createServer(async (req, res) => {
        authorizations.push(req.headers.authorization);
        if (options.auth && req.headers.authorization !== options.auth) {
          res.writeHead(401, { "content-type": "text/plain" }).end("unauthorized");
          return;
        }
        if (req.method === "DELETE") return void res.writeHead(200).end();
        let body = "";
        for await (const chunk of req) body += chunk;
        const reply = await handle(JSON.parse(body) as Rpc);
        if (!reply) return void res.writeHead(202).end();
        res
          .writeHead(200, { "content-type": "application/json", "mcp-session-id": "s1" })
          .end(JSON.stringify(reply));
      });
      server.listen(port, "127.0.0.1", () => {
        port = (server.address() as AddressInfo).port;
        resolve();
      });
    });
  await listen();
  return {
    url: `http://127.0.0.1:${port}/mcp`,
    authorizations,
    stop: () =>
      new Promise<void>((resolve) => {
        server.closeAllConnections();
        server.close(() => resolve());
      }),
    restart: listen,
  };
}
