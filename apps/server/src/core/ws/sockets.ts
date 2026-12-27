/**
 * HTTP server 分开接收网页、工作环境和设备的 WebSocket。设备只接受无 Origin 的 TLS 连接，或来自回环的受限 HTTP 连接。
 * TLS 代理必须经回环连接并覆盖 X-Forwarded-Proto，公网不得通过未加密的代理访问设备通道。
 *
 * 网页没登录时握手直接回 401，不建立连接：浏览器里表现为没有 `open`、只有 `error` 和 `close`。
 * 按 cookie 认成员要查账号的数据，这里不认识账号，由 `app.ts` 把认证函数（`authenticate`）传进来。
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { TLSSocket } from "node:tls";
import { WebSocketServer, type WebSocket } from "ws";
import type { Hub } from "#core/hub/hub.ts";
import type { Events, WebClient } from "./events.ts";

// 网页发来的消息只有接入模型时的回答，最长的是粘贴回来的授权地址，64 KB 足够；超过的 ws 会直接断开连接。
const WEB_MAX_PAYLOAD = 64 * 1024;
// runner 发来的一条消息最大多少字节。正常的消息里最大的是带着 Bot 记忆全文的那几种，远小于这个数；
// 文件内容走 HTTP，不走这里。不设的话 `ws` 默认是 100 MB。
const RUNNER_MAX_PAYLOAD = 16 * 1024 * 1024;
// 设备回执最长的文本经过 JSON 转义后仍应能传输，文件正文走单独的 HTTP 接口。
const DEVICE_MAX_PAYLOAD = 256 * 1024;
const DEVICE_MAX_CONNECTIONS = 256;
const DEVICE_UPGRADE_BURST = 64;
const DEVICE_UPGRADES_PER_MS = 2 / 1000;
// 每隔这么久给网页和 runner 的连接各发一次 ping：中间有反向代理时，长时间没有数据的连接会被它断开（nginx 默认 60 秒）。
const PING_EVERY = 30_000;

const ignore = () => {};

type UpgradeListener = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

function isLoopback(address: string | undefined): boolean {
  return address === "127.0.0.1" || address === "::1" || address === "::ffff:127.0.0.1";
}

function protectedDeviceRequest(req: IncomingMessage): boolean {
  if (req.headers.origin !== undefined) return false;
  if (req.socket instanceof TLSSocket && req.socket.encrypted) return true;
  if (!isLoopback(req.socket.remoteAddress) || !isLoopback(req.socket.localAddress)) return false;
  if (req.headers["x-forwarded-proto"] === "https") return true;
  if (Object.keys(req.headers).some((key) => key === "forwarded" || key.startsWith("x-forwarded-")))
    return false;
  return /^(?:127\.0\.0\.1|\[::1\])(?::\d{1,5})?$/.test(req.headers.host ?? "");
}

function localWorkspace(req: IncomingMessage) {
  const address = req.socket.localAddress;
  if (
    !address ||
    req.socket.remoteAddress !== address ||
    req.headers.origin !== undefined ||
    Object.keys(req.headers).some((key) => key === "forwarded" || key.startsWith("x-forwarded-"))
  )
    return false;
  const host = URL.parse("http://" + (req.headers.host ?? ""));
  return host?.hostname === address || host?.hostname === "[" + address + "]";
}

function sameWebOrigin(req: IncomingMessage, configured: string | undefined) {
  if (req.headers.origin === undefined) return true;
  const tls = req.socket instanceof TLSSocket && req.socket.encrypted;
  const proxy =
    isLoopback(req.socket.remoteAddress) && req.headers["x-forwarded-proto"] === "https";
  const site = configured ?? (tls || proxy ? "https://" : "http://") + (req.headers.host ?? "");
  return URL.parse(site)?.origin === req.headers.origin;
}

/**
 * 按握手请求带来的 cookie 认出网页连接是谁的。
 * @param cookieHeader 请求头 `Cookie` 的原文
 * @returns 登录会话有效时是这条连接属于谁；没带 cookie、会话不存在或已过期时是 `undefined`（握手回 401）
 */
export type Authenticate = (cookieHeader: string | undefined) => Promise<WebClient | undefined>;

/**
 * 在一个 HTTP server 上接管 WebSocket 的握手。只调用一次。
 * @param server Node 的 HTTP server（`serve()` 的返回值或 `createServer()`）
 * @param deps `authenticate` 认网页的连接；可选的 `deviceIdentity` 自行鉴权并维护设备心跳
 * @returns `close` 停掉定时的 ping 并断开全部连接，关 server 之前调用
 */
export function mountSockets(
  server: { on(event: "upgrade", listener: UpgradeListener): unknown },
  {
    hub,
    events,
    authenticate,
    deviceIdentity,
    serverUrl,
  }: {
    hub: Hub;
    events: Events;
    authenticate: Authenticate;
    deviceIdentity?: { attach(ws: WebSocket): void };
    serverUrl?: string | undefined;
  },
): { close: () => void } {
  const runners = new WebSocketServer({ noServer: true, maxPayload: RUNNER_MAX_PAYLOAD });
  const web = new WebSocketServer({ noServer: true, maxPayload: WEB_MAX_PAYLOAD });
  const devices = new WebSocketServer({ noServer: true, maxPayload: DEVICE_MAX_PAYLOAD });
  let deviceUpgradeTokens = DEVICE_UPGRADE_BURST;
  let deviceUpgradeTime = performance.now();

  server.on("upgrade", (req, socket, head) => {
    const path = URL.parse(req.url ?? "/", "http://localhost")?.pathname;
    if (path === "/ws/runner" || path === "/ws") {
      socket.on("error", ignore);
      const authorized =
        path === "/ws"
          ? sameWebOrigin(req, serverUrl)
          : protectedDeviceRequest(req) || localWorkspace(req);
      if ((path === "/ws/runner" && req.url !== path) || !authorized)
        return socket.end(
          "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
      if (path === "/ws/runner")
        return runners.handleUpgrade(req, socket, head, (ws) => hub.attach(ws));
    }
    if (path === "/ws/device") {
      if (!deviceIdentity) return socket.destroy();
      socket.on("error", ignore);
      if (req.url !== path || !protectedDeviceRequest(req)) {
        return socket.end(
          "HTTP/1.1 403 Forbidden\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
      }
      const now = performance.now();
      deviceUpgradeTokens = Math.min(
        DEVICE_UPGRADE_BURST,
        deviceUpgradeTokens + (now - deviceUpgradeTime) * DEVICE_UPGRADES_PER_MS,
      );
      deviceUpgradeTime = now;
      if (deviceUpgradeTokens < 1 || devices.clients.size >= DEVICE_MAX_CONNECTIONS) {
        return socket.end(
          "HTTP/1.1 429 Too Many Requests\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
        );
      }
      deviceUpgradeTokens--;
      return devices.handleUpgrade(req, socket, head, (ws) => deviceIdentity.attach(ws));
    }
    if (path !== "/ws") return socket.destroy();
    // 查登录会话期间继续监听 socket 错误，避免对方断开令进程退出。
    authenticate(req.headers.cookie)
      .then((client) => {
        socket.off("error", ignore);
        if (!client)
          return socket.end(
            "HTTP/1.1 401 Unauthorized\r\nConnection: close\r\nContent-Length: 0\r\n\r\n",
          );
        web.handleUpgrade(req, socket, head, (ws) => events.attach(ws, client));
      })
      .catch((error: unknown) => {
        console.error("/ws 握手时查登录会话出错：", error);
        socket.destroy();
      });
  });

  const ping = setInterval(() => {
    // runner 的连接也要 ping：空闲的机器很久没有任何消息，反向代理会按读超时把连接断掉，runner 就不停地重连。
    for (const ws of [...web.clients, ...runners.clients]) if (ws.readyState === ws.OPEN) ws.ping();
  }, PING_EVERY);
  // 只剩这个定时器时不拦着进程退出。
  ping.unref();

  return {
    close() {
      clearInterval(ping);
      for (const ws of [...runners.clients, ...web.clients, ...devices.clients]) ws.terminate();
    },
  };
}
