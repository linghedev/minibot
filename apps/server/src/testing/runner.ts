/**
 * 只给测试用：假的 WebSocket 连接，以及用它假扮一台 runner 连上 hub、走一遍握手。正式代码不引用。
 *
 * 两种握手：`connectRunner` 只发 `hello` 不等结果，给同步鉴权的 hub（`joinKeyOnly`）用；`joinRunner` 和真的 runner 一样等 `welcome`，
 * 记下拿到的机器凭证，同一台机器下次自动用凭证连接，给 `testDeps` 建的 hub 用。
 */
import { EventEmitter } from "node:events";
import { type Hello, PROTOCOL_VERSION, REJECT_REASON } from "@minibot/protocol";
import type { WebSocket } from "ws";
import type { Db } from "#core/db/client.ts";
import type { Admission, Hub } from "#core/hub/hub.ts";

/** 只有通过生产隔离验证的平台才能在真实 Runner 用例中执行本地文件和命令工具。 */
export const skipWorkspaceFiles =
  process.platform === "darwin" && !!process.getuid?.() && !!process.geteuid?.()
    ? false
    : "需要非 root 的 macOS 系统隔离";

/** `testDeps` 里的加入密钥，测试里假扮 runner 发 `hello` 时用。 */
export const TEST_JOIN_KEY = "test-join-key";

/** `testDeps` 里的主机加入密钥（正式运行时每次启动随机生成，只交给主机 runner）。 */
export const TEST_HOST_KEY = "test-host-key";

/** 部署者为测试中的额外工作环境配置的专用密钥。 */
export const TEST_WORKSPACE_KEY = "test-workspace-key";

/**
 * 只核对加入密钥、不碰数据库的握手鉴权，给不连数据库的 hub 测试用：加入密钥对的一律接受，带机器凭证的一律拒绝。
 * @param joinKey 加入密钥
 */
export function joinKeyOnly(joinKey: string): (hello: Hello) => Admission {
  return (hello) =>
    hello.joinKey === joinKey ? { ok: true, hello } : { ok: false, reason: REJECT_REASON.joinKey };
}

/**
 * 假的 WebSocket 连接，代替 `ws` 的连接交给 hub 或 events：`sent` 记下 server 发来的每条消息（已解析），
 * `receive` 假装对方发来一条，`close` 假装连接关闭（server 主动关时 `closed` 里是关闭码和原因）。
 * 只实现了 hub 和 events 用到的成员，传进去时要转成 `WebSocket`（`asWebSocket`）。
 */
export class FakeSocket extends EventEmitter {
  readonly OPEN = 1;
  readyState = 1;
  // 各个测试断言的消息种类不同，这里不限定类型。
  sent: any[] = [];
  closed?: { code: number; reason: string };
  send(text: string) {
    this.sent.push(JSON.parse(text));
  }
  close(code = 1005, reason = "") {
    this.closed = { code, reason };
    this.readyState = 3;
    this.emit("close");
  }
  receive(message: unknown) {
    this.emit("message", typeof message === "string" ? message : JSON.stringify(message));
  }
  /** 当成 `ws` 的连接传给 hub 或 events。 */
  asWebSocket(): WebSocket {
    return this as unknown as WebSocket;
  }
}

/**
 * 假扮一台 runner 连上 hub 并发 `hello`，不等握手鉴权的结果，给同步鉴权的 hub（`joinKeyOnly`）用。
 * 默认是机器 `m1`、名称「主机」、带 `host`、加入密钥 `TEST_JOIN_KEY`。
 * @param over 要换掉的 `hello` 字段；给了 `credential` 时不带加入密钥
 * @returns 这条假连接：`sent[0]` 是 hub 回的 `welcome`；被拒绝时 `closed` 有值
 */
export function connectRunner(hub: Hub, over: Partial<Hello> = {}): FakeSocket {
  const hello: Hello = {
    type: "hello",
    protocol: PROTOCOL_VERSION,
    ...(over.credential === undefined && { joinKey: TEST_JOIN_KEY }),
    machineId: "m1",
    name: "主机",
    os: "linux",
    arch: "x64",
    version: "0",
    host: true,
    running: [],
    ...over,
  };
  const ws = new FakeSocket();
  hub.attach(ws.asWebSocket());
  ws.receive(hello);
  return ws;
}

// `joinRunner` 记下的各台机器拿到的机器凭证，按数据库分开：同一个库上重新建的 hub（模拟 server 重启）也认得。
// 没有登记过数据库的 hub（不是 `testDeps` 建的）按 hub 自己分开。
const credentials = new WeakMap<object, Map<string, string>>();
const databases = new WeakMap<Hub, Db>();
const credentialsOf = (hub: Hub) => {
  const owner = databases.get(hub) ?? hub;
  const known = credentials.get(owner) ?? new Map<string, string>();
  credentials.set(owner, known);
  return known;
};

/**
 * 登记 `hub` 连的是哪个数据库，之后 `joinRunner` 在这个 hub 上记下的机器凭证按数据库共用。`testDeps` 每建一套 hub 调用一次。
 */
export function shareCredentials(hub: Hub, db: Db): void {
  databases.set(hub, db);
}

/**
 * 假扮一台 runner 走一遍和真的一样的握手，等到 hub 回 `welcome` 或关闭连接，给 `testDeps` 建的 hub 用。
 * 默认是主机 `m1`（名称「主机」，用 `TEST_HOST_KEY` 加入）；`host: false` 的默认用 `TEST_WORKSPACE_KEY` 加入。
 * 这台机器在这个 hub（`testDeps` 建的按它的数据库算）上加入过时，自动用上次拿到的凭证；显式传密钥或凭证时使用传入值。
 * @returns 这条假连接：`sent[0]` 是 `welcome`（新机器的带着 `credential`）；被拒绝时 `closed` 有值
 */
export async function joinRunner(hub: Hub, over: Partial<Hello> = {}): Promise<FakeSocket> {
  const machineId = over.machineId ?? "m1";
  const known = credentialsOf(hub);
  const saved = known.get(machineId);
  const proof =
    over.joinKey !== undefined || over.credential !== undefined || over.workspaceKey !== undefined
      ? { joinKey: undefined }
      : saved !== undefined
        ? { credential: saved }
        : over.host === false
          ? { joinKey: undefined, workspaceKey: TEST_WORKSPACE_KEY }
          : { joinKey: TEST_HOST_KEY };
  const ws = connectRunner(hub, { ...proof, ...over });
  const deadline = Date.now() + 5000;
  while (ws.sent.length === 0 && !ws.closed) {
    if (Date.now() > deadline) throw new Error("hub 一直没有回 welcome");
    await new Promise((r) => setTimeout(r, 5));
  }
  const welcome = ws.sent[0];
  if (welcome?.type === "welcome" && welcome.credential) known.set(machineId, welcome.credential);
  else if (welcome?.type === "welcome" && over.credential) known.set(machineId, over.credential);
  return ws;
}

/**
 * 测试里记下的 `machineId` 在 `hub` 上的机器凭证（`joinRunner` 加入时拿到的）。
 * @throws 这台机器还没有用 `joinRunner` 加入过这个 hub
 */
export const credentialOf = (hub: Hub, machineId: string): string => {
  const credential = credentialsOf(hub).get(machineId);
  if (credential === undefined) throw new Error(`机器 ${machineId} 还没有用 joinRunner 加入过`);
  return credential;
};
