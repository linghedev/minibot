/**
 * 一条会自己重连的 WebSocket 连接：断了、或者没连上，就按 1、2、4…最多 30 秒的间隔再连，直到调用方关掉它。
 * 只管连接本身，不知道上面传的是什么。不依赖 React，`WebSocket` 可以换成假的来测试。
 */

/** 连接的状态。`connecting` 是第一次还没连上；`reconnecting` 是断过或失败过，正在等下一次重连。 */
export type SocketStatus = "connecting" | "open" | "reconnecting";

/** `connectSocket` 的参数。回调里抛出的异常不会被接住。 */
export type SocketOptions = {
  url: string;
  /** 每次连上时调用，包括重连。 */
  onOpen: () => void;
  /** 每次没连上、或者连上之后断开时调用。 */
  onDown: () => void;
  onMessage: (data: unknown) => void;
  onStatus: (status: SocketStatus) => void;
  /** 测试时换成假的，默认用全局的 `WebSocket`。 */
  WebSocket?: typeof WebSocket;
};

/** 第 `attempt` 次重连前等多久（毫秒），从 0 数起：1 秒起每次翻倍，最多 30 秒。 */
function retryDelay(attempt: number): number {
  return Math.min(30_000, 1000 * 2 ** Math.min(attempt, 5));
}

/**
 * 建立连接并保持。
 * @returns `send` 在连接没开着时不发送并返回 `false`；`close` 之后不再重连，也不再调用任何回调
 */
export function connectSocket(options: SocketOptions) {
  const Socket = options.WebSocket ?? WebSocket;
  let ws: WebSocket | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let attempt = 0;
  let closed = false;

  const open = () => {
    const current = new Socket(options.url);
    ws = current;
    current.addEventListener("open", () => {
      if (closed) return;
      attempt = 0;
      options.onStatus("open");
      options.onOpen();
    });
    current.addEventListener("message", (event) => {
      if (!closed) options.onMessage(event.data);
    });
    // 没连上时浏览器先发 error 再发 close，所以只听 close 就够了。
    current.addEventListener("close", () => {
      if (closed) return;
      ws = undefined;
      options.onStatus("reconnecting");
      options.onDown();
      timer = setTimeout(open, retryDelay(attempt++));
    });
  };
  open();

  return {
    send(data: string): boolean {
      if (ws?.readyState !== Socket.OPEN) return false;
      ws.send(data);
      return true;
    },
    close(): void {
      closed = true;
      clearTimeout(timer);
      ws?.close();
    },
  };
}
