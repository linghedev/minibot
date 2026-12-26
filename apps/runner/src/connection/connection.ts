/**
 * 和 server 的连接：主动连上 `/ws/runner`，先发 `hello` 握手，收到 `welcome` 才算连上；断线后按 1 秒到 30 秒退避重连，
 * 执行中的任务不受影响。被 server 拒绝（`REJECT_CODE`）时打印下一步怎么做，以 `REJECTED_EXIT_CODE` 退出，不再重连。
 *
 * 第一次连接用加入密钥加入，server 在 `welcome` 里发来机器凭证，存进数据目录（`machine/home.ts` 的 `machineFile`），以后都用它连接。
 * 收到 `welcome` 后先补发每个任务的发件箱里 server 还没收到的部分（`jobs/job-state.ts`），再重发还在等结果的工具调用（`calls.ts`）。
 * 收到的每条消息先经 `@minibot/protocol` 的 `parseServerMessage` 校验，再按种类交给任务（`jobs/jobs.ts`）或 `calls.ts`。
 */
import { arch, platform } from "node:os";
import {
  type Abort,
  type Ack,
  type Done,
  type EventMessage,
  type Hello,
  type Job,
  PROTOCOL_VERSION,
  REJECT_CODE,
  type RunnerMessage,
  type Steer,
  parseServerMessage,
} from "@minibot/protocol";
import { rejectHint } from "#cli/reject.ts";
import { REJECTED_EXIT_CODE } from "#cli/service.ts";
import { machineFile, saveMachine } from "#machine/home.ts";
import { createCalls } from "./calls.ts";

// 这台机器是谁，以及握手时报给 server 的内容。
type ConnectionOptions = {
  /** server 的地址，不带结尾的 `/`。 */
  serverUrl: string;
  machineId: string;
  /** 机器凭证。还没有时用 `joinKey` 加入，加入后由 `welcome` 填上。 */
  credential?: string | undefined;
  joinKey: string;
  name: string;
  host: boolean;
  version: string;
  pi?: Hello["pi"];
};

// 收到 server 的消息后交给任务的部分，由 `jobs/jobs.ts` 的 `createJobs` 提供。
type JobHandlers = {
  /** 还没收到 `ack` 的任务的 id，写进 `hello.running`。 */
  running(): string[];
  /** 收到 `welcome` 时调用：返回要补发的消息，按顺序发出。 */
  unacked(acked: Record<string, number>): (EventMessage | Done)[];
  start(job: Job): void;
  steer(msg: Steer): void;
  abort(msg: Abort): void;
  ack(msg: Ack): void;
};

/**
 * 建一条到 server 的连接，一个 runner 进程一条，调用 `connect` 后才开始连。
 * - `send`：连接可用并且已经收到 `welcome` 时发出消息、返回 `true`；否则什么都不做，返回 `false`。
 * - `calls`：由 server 执行的工具调用（`calls.ts`），经这条连接收发。
 * - `connect`：开始连接，断线后自己重连；建好第一个 WebSocket 就返回，不等连上。
 */
export function createConnection(options: ConnectionOptions) {
  const { serverUrl, machineId } = options;
  // 加入之后由 `welcome` 填上；有它时不再用加入密钥。
  let credential = options.credential;
  let ws: WebSocket | undefined;
  let ready = false;
  let retryMs = 1000;

  // 连接可用就发，不管有没有收到 `welcome`：补发发件箱时用。
  function write(msg: RunnerMessage): boolean {
    if (ws?.readyState !== WebSocket.OPEN) return false;
    ws.send(JSON.stringify(msg));
    return true;
  }

  // 收到 `welcome` 之前不发：那时 server 还没有确认这条连接。
  const send = (msg: RunnerMessage): boolean => ready && write(msg);
  const calls = createCalls(send);

  async function onMessage(jobs: JobHandlers, text: string) {
    const msg = parseServerMessage(text);
    if (!msg) return console.error(`runner: 收到无法识别的消息：${text.slice(0, 200)}`);
    if (msg.type === "welcome") {
      if (msg.credential && !credential) {
        try {
          await saveMachine(machineId, msg.credential);
        } catch (error) {
          // 存不下凭证，下次启动就只能再作为一台新机器加入：现在就停下，让人先把数据目录修好。
          console.error(
            `runner: 已加入 server，但机器凭证写不进 ${machineFile}：${(error as Error).message}。修好数据目录的权限后删掉网页上新出现的这台机器，再重新启动 runner。`,
          );
          process.exit(REJECTED_EXIT_CODE);
        }
        credential = msg.credential;
        console.log(`runner: 已作为新机器加入，机器凭证存在 ${machineFile}，以后用它连接`);
      }
      for (const m of jobs.unacked(msg.acked)) write(m);
      ready = true;
      retryMs = 1000;
      calls.resend();
      console.log("runner: 已连接", serverUrl);
    } else if (msg.type === "job") jobs.start(msg);
    else if (msg.type === "steer") jobs.steer(msg);
    else if (msg.type === "abort") jobs.abort(msg);
    else if (msg.type === "ack") jobs.ack(msg);
    else if (msg.type === "result") calls.settle(msg);
  }

  function connect(jobs: JobHandlers) {
    ready = false;
    const hello: Hello = {
      type: "hello",
      protocol: PROTOCOL_VERSION,
      ...(credential ? { credential } : { joinKey: options.joinKey }),
      machineId,
      name: options.name,
      os: platform(),
      arch: arch(),
      version: options.version,
      host: options.host,
      ...(options.pi && { pi: options.pi }),
      running: jobs.running(),
    };
    // Node 22 和 Bun 都自带 WebSocket 客户端，runner 不需要 ws 这个依赖。
    const socket = new WebSocket(new URL("/ws/runner", serverUrl.replace(/^http/, "ws")));
    ws = socket;
    socket.addEventListener("open", () => socket.send(JSON.stringify(hello)));
    socket.addEventListener("message", (e) => void onMessage(jobs, String(e.data)));
    socket.addEventListener("close", (e) => {
      if (ws !== socket) return;
      ready = false;
      if (e.code === REJECT_CODE) {
        console.error(`runner: server 拒绝连接：${e.reason}`);
        const hint = rejectHint(e.reason, machineFile);
        if (hint) console.error(`runner: ${hint}`);
        process.exit(REJECTED_EXIT_CODE);
      }
      console.error(
        `runner: 连接断开，${retryMs / 1000} 秒后重连${e.reason ? `：${e.reason}` : ""}`,
      );
      setTimeout(() => connect(jobs), retryMs);
      retryMs = Math.min(retryMs * 2, 30_000);
    });
  }

  return { send, calls, connect };
}
