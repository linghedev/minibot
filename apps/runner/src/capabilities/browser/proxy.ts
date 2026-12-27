/** Chromium 使用的本地 HTTPS CONNECT 代理。仅限定站点时启用。使用个人登录资料的设备另行检查公网地址。 */
import type { LookupAddress } from "node:dns";
import { lookup } from "node:dns/promises";
import http from "node:http";
import { connect, createServer, type Server, type Socket } from "node:net";
import { publicAddress } from "#runtime/public-network.ts";

type Network = {
  resolve(hostname: string): Promise<LookupAddress[]>;
  connect(address: LookupAddress, port: number): Socket;
};
const network: Network = {
  resolve: (hostname) => lookup(hostname.replace(/^\[|\]$/gu, ""), { all: true }),
  connect: ({ address, family }, port) => connect({ host: address, family, port }),
};

const denied = "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n";
const idleMs = 60_000;

async function loopback(server: Server) {
  return new Promise<number>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const address = server.address();
      if (!address || typeof address === "string") reject(new Error("无法启动浏览器出站代理"));
      else resolve(address.port);
    });
  });
}

/** 启动只监听 IPv4 环回的单会话代理。关闭时断开浏览器与各目的地的全部套接字。 */
export async function startBrowserProxy(
  origins: ReadonlySet<string>,
  transport: Network = network,
  device = false,
) {
  const targets = new Map<string, { hostname: string; port: number }>();
  for (const origin of origins) {
    const { hostname, port } = new URL(origin);
    const number = Number(port || 443);
    targets.set(`${hostname}:${number}`, { hostname, port: number });
  }
  const sockets = new Set<Socket>();
  const server = http.createServer({ maxHeaderSize: 8192, headersTimeout: 5000 }, (_req, res) => {
    res.writeHead(403, { connection: "close" }).end();
  });
  // Chromium 把 WebSocket 优先路由到其他协议的代理，这个端口只接收连接后立即断开。
  const blocked = createServer((socket) => socket.destroy());
  server.maxConnections = 128;
  server.on("upgrade", (_req, socket) => socket.end(denied));
  server.on("connection", track);
  server.on("connect", (request, client, head) => {
    const target = request.url && targets.get(request.url);
    if (!target || head.length) {
      client.end(denied);
      return;
    }
    const deadline = setTimeout(() => client.destroy(), 10_000);
    deadline.unref();
    client.once("close", () => clearTimeout(deadline));
    void transport
      .resolve(target.hostname)
      .then((answers) => {
        if (client.destroyed) return;
        const address = device ? publicAddress(answers) : answers[0];
        if (!address) {
          client.end(denied);
          return;
        }
        const upstream = transport.connect(address, target.port);
        track(upstream);
        client.once("close", () => upstream.destroy());
        upstream.once("error", () => client.destroy());
        upstream.once("connect", () => {
          clearTimeout(deadline);
          client.write("HTTP/1.1 200 Connection Established\r\n\r\n");
          client.pipe(upstream).pipe(client);
        });
      })
      .catch(() => client.end(denied));
  });

  function track(socket: Socket) {
    sockets.add(socket);
    socket.setTimeout(idleMs, () => socket.destroy());
    socket.on("error", () => socket.destroy());
    socket.once("close", () => sockets.delete(socket));
  }

  let closing: Promise<void> | undefined;
  function close() {
    closing ??= Promise.all(
      [server, blocked].map(
        (listener) => new Promise<void>((resolve) => listener.close(() => resolve())),
      ),
    ).then(() => undefined);
    for (const socket of sockets) socket.destroy();
    return closing;
  }

  try {
    const port = await loopback(server);
    const blockedPort = await loopback(blocked);
    server.on("error", () => void close());
    blocked.on("error", () => void close());
    return { port, blockedPort, close };
  } catch (error) {
    await close();
    throw error;
  }
}
