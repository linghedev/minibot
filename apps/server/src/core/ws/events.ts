/**
 * 推给网页的事件（`/ws`）：记着每条在线的网页连接属于哪个登录会话，把 `ServerEvent` 发给全部连接或某一个登录会话的连接，
 * 并把网页发来的 `ClientMessage` 校验后交给登记进来的处理函数。别的模块只调用这里的函数，不直接碰 WebSocket。
 *
 * 连接是谁的，由握手时的 cookie 决定（`sockets.ts`），到这里已经鉴权过。事件不存、不补发：断线期间的事件网页收不到，
 * 重连后它自己把数据重新取一遍（见 `@minibot/protocol/api` 里 `ServerEvent` 的说明）。
 */
import type { ClientMessage, Member, ServerEvent } from "@minibot/protocol/api";
import type { WebSocket } from "ws";

/** 一条网页连接是谁的：`sessionId` 是登录会话的标识（`findSession` 返回的 `id`），同一个登录会话开几个标签页就有几条连接。 */
export type WebClient = { sessionId: string; member: Member };

/**
 * 发给所有在线网页的事件。`login` 只能用 `publishTo` 发给发起接入的那个登录会话，`read`（D3）只能用 `publishToMember`
 * 发给那个成员自己，所以都不在里面。
 */
export type BroadcastEvent = Exclude<
  ServerEvent,
  { type: "login" } | { type: "read" } | { type: "device.request" } | { type: "app.notification" }
>;

type Handler<T extends ClientMessage["type"]> = (
  message: Extract<ClientMessage, { type: T }>,
  from: WebClient,
) => void | Promise<void>;

// `loginId` 是网页用 `crypto.randomUUID()` 生成的，`value` 是用户填的内容或粘贴回来的地址；长度上限只是为了挡住明显不对的消息。
const MAX_ID = 100;
const MAX_VALUE = 10_000;

const filled = (value: unknown, max: number): value is string =>
  typeof value === "string" && value.trim() !== "" && value.length <= max;

/**
 * 解析网页经 `/ws` 发来的一条消息。内容来自网络，不可信。
 * @param text WebSocket 收到的原始文本
 * @returns 字段齐全、类型正确的消息；不是 JSON、`type` 不认识、缺字段或超长时返回 `undefined`
 */
export function parseClientMessage(text: string): ClientMessage | undefined {
  let raw: unknown;
  try {
    raw = JSON.parse(text);
  } catch {
    // 不是 JSON，按格式不对处理
    return undefined;
  }
  if (typeof raw !== "object" || raw === null) return undefined;
  const { type, loginId, value } = raw as Record<string, unknown>;
  if (!filled(loginId, MAX_ID)) return undefined;
  if (type === "login.cancel") return { type, loginId };
  if (type === "login.answer" && typeof value === "string" && value.length <= MAX_VALUE)
    return { type, loginId, value };
  return undefined;
}

/** 在线的网页连接，以及往它们发事件、收它们消息的入口。 */
export type Events = ReturnType<typeof createEvents>;

/** 创建事件推送。一个 server 进程只建一个（`app.ts` 装配时建），传给要发事件的模块。 */
export function createEvents() {
  const clients = new Map<WebSocket, WebClient>();
  const handlers = new Map<string, Handler<ClientMessage["type"]>>();
  const goneListeners: ((sessionId: string) => void)[] = [];

  const online = (sessionId: string) =>
    [...clients.values()].some((client) => client.sessionId === sessionId);

  // 一条连接拿掉之后调用：这个登录会话没有别的连接了，就通知登记进来的函数。
  function left(sessionId: string) {
    if (online(sessionId)) return;
    for (const listener of goneListeners) {
      try {
        listener(sessionId);
      } catch (error) {
        // 这里是 WebSocket 的事件回调，抛出去会让进程退出。
        console.error("处理网页连接断开出错：", error);
      }
    }
  }

  function deliver(event: ServerEvent, only?: (client: WebClient) => boolean) {
    const text = JSON.stringify(event);
    for (const [ws, client] of clients) {
      if (only && !only(client)) continue;
      // 正在关闭的连接还没从 `clients` 里拿掉，往它发会出错。
      if (ws.readyState === ws.OPEN) ws.send(text);
    }
  }

  function dispatch(client: WebClient, text: string) {
    const message = parseClientMessage(text);
    const handler = message && handlers.get(message.type);
    if (!handler) return;
    // 处理函数同步抛的错和返回的 Promise 的失败都在这里接住：这里是 WebSocket 的事件回调，抛出去会让进程退出。
    (async () => handler(message, client))().catch((error: unknown) =>
      console.error(`处理网页发来的 ${message.type} 出错：`, error),
    );
  }

  return {
    /**
     * 接管一条已经鉴权过的网页连接，直到它关闭。之后的事件会发给它，它发来的消息校验后交给 `handle` 登记的处理函数；
     * 格式不对的、还没有处理函数的消息直接丢掉，不回复。
     */
    attach(ws: WebSocket, client: WebClient): void {
      clients.set(ws, client);
      ws.on("message", (data) => dispatch(client, String(data)));
      // `closeSession` 已经拿掉的连接随后也会触发 close，那时不用再处理一遍。
      ws.on("close", () => clients.delete(ws) && left(client.sessionId));
      // 连接出错后 ws 会接着触发 close；没有监听函数的 error 事件会变成未捕获的异常，让进程退出。
      ws.on("error", () => {});
    },

    /** 把事件发给所有在线的网页。没有网页在线时什么都不做。 */
    publish(event: BroadcastEvent): void {
      deliver(event);
    },

    /**
     * 只发给某一个登录会话的连接（它开着的每个标签页都会收到），别的成员、同一个成员的别的浏览器都收不到。
     * @param sessionId 登录会话的标识：接口里用 `c.get("sessionId")` 取，`/ws` 的处理函数里是 `from.sessionId`
     */
    publishTo(sessionId: string, event: ServerEvent): void {
      deliver(event, (client) => client.sessionId === sessionId);
    },

    /**
     * 只发给某一个成员的全部连接：他在每个浏览器、每个标签页里的。D3 的 `read` 事件用它，同一个成员在别的浏览器里读过，这边同步消掉。
     * @param memberId 成员的 id（`currentMember(c).id`）
     */
    publishToMember(memberId: string, event: ServerEvent): void {
      deliver(event, (client) => client.member.id === memberId);
    },

    /**
     * 登记网页发来的某一种消息由谁处理，每种只有一个处理函数，重复登记时后一个替换前一个。
     * 处理函数收到的消息已经校验过；`from` 是发消息的那条连接属于谁。处理函数抛错或返回失败的 Promise 时只打印，连接不受影响。
     */
    handle<T extends ClientMessage["type"]>(type: T, handler: Handler<T>): void {
      // 按 `type` 存取，取出来时消息的类型和登记时的一致；Map 的值类型表达不了这种对应关系，所以转一次。
      handlers.set(type, handler as unknown as Handler<ClientMessage["type"]>);
    },

    /** 关掉某一个登录会话的全部连接，登出时调用：这个会话已经失效，不应该再收到事件。 */
    closeSession(sessionId: string): void {
      for (const [ws, client] of clients) {
        if (client.sessionId !== sessionId) continue;
        clients.delete(ws);
        ws.close(4401, "已经登出");
      }
      left(sessionId);
    },

    /** 这个登录会话现在有没有在线的网页连接。没有时 `publishTo` 发的事件没有人收。 */
    connected(sessionId: string): boolean {
      return online(sessionId);
    },

    /**
     * 登记一个函数：某个登录会话的最后一条连接断开时（关了网页、断网、登出）调用它，可以登记多个。
     * 进行到一半、要靠这个登录会话接着回答的事（接入模型）用它来收尾。函数抛错时只打印。
     */
    onSessionGone(listener: (sessionId: string) => void): void {
      goneListeners.push(listener);
    },
  };
}
