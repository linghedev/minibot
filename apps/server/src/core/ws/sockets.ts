/**
 * HTTP server 上的两个 WebSocket 入口：`/ws/runner` 是各台机器的 runner，交给 hub（它按 `hello` 里的机器凭证或加入密钥鉴权）；
 * `/ws` 是网页，握手时用登录的 cookie 鉴权，通过后交给 `events.ts`。别的地址一律断开。
 *
 * 网页没登录时握手直接回 401，不建立连接：浏览器里表现为没有 `open`、只有 `error` 和 `close`。
 * 按 cookie 认成员要查账号的数据，这里不认识账号，由 `app.ts` 把认证函数（`authenticate`）传进来。
 */
import type { IncomingMessage } from "node:http";
import type { Duplex } from "node:stream";
import { WebSocketServer } from "ws";
import type { Hub } from "#core/hub/hub.ts";
import type { Events, WebClient } from "./events.ts";

// 网页发来的消息只有接入模型时的回答，最长的是粘贴回来的授权地址，64 KB 足够；超过的 ws 会直接断开连接。
const WEB_MAX_PAYLOAD = 64 * 1024;
// runner 发来的一条消息最大多少字节。正常的消息里最大的是带着 Bot 记忆全文的那几种，远小于这个数；
// 文件内容走 HTTP，不走这里。不设的话 `ws` 默认是 100 MB。
const RUNNER_MAX_PAYLOAD = 16 * 1024 * 1024;
// 每隔这么久给网页和 runner 的连接各发一次 ping：中间有反向代理时，长时间没有数据的连接会被它断开（nginx 默认 60 秒）。
const PING_EVERY = 30_000;

const ignore = () => {};

type UpgradeListener = (req: IncomingMessage, socket: Duplex, head: Buffer) => void;

/**
 * 按握手请求带来的 cookie 认出网页连接是谁的。
 * @param cookieHeader 请求头 `Cookie` 的原文
 * @returns 登录会话有效时是这条连接属于谁；没带 cookie、会话不存在或已过期时是 `undefined`（握手回 401）
 */
export type Authenticate = (cookieHeader: string | undefined) => Promise<WebClient | undefined>;

/**
 * 在一个 HTTP server 上接管 WebSocket 的握手。只调用一次。
 * @param server Node 的 HTTP server（`serve()` 的返回值或 `createServer()`）
 * @param deps `authenticate` 认网页的连接；它出错时只打印并断开这次握手
 * @returns `close` 停掉定时的 ping 并断开全部连接，关 server 之前调用
 */
export function mountSockets(
  server: { on(event: "upgrade", listener: UpgradeListener): unknown },
  { hub, events, authenticate }: { hub: Hub; events: Events; authenticate: Authenticate },
): { close: () => void } {
  const runners = new WebSocketServer({ noServer: true, maxPayload: RUNNER_MAX_PAYLOAD });
  const web = new WebSocketServer({ noServer: true, maxPayload: WEB_MAX_PAYLOAD });

  server.on("upgrade", (req, socket, head) => {
    const path = new URL(req.url ?? "/", "http://localhost").pathname;
    if (path === "/ws/runner")
      return runners.handleUpgrade(req, socket, head, (ws) => hub.attach(ws));
    if (path !== "/ws") return socket.destroy();
    // 查登录会话要等数据库，这期间连接上的错误（对方已经断开）没有别人接，不接住会让进程退出。
    socket.on("error", ignore);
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
      for (const ws of [...runners.clients, ...web.clients]) ws.terminate();
    },
  };
}
