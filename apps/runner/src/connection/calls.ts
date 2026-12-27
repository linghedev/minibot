/**
 * 需要 server 执行的工具调用（`routine`、`skill`、`mcp`、连接工具、`team_memory`）：发一条 `call`，等对应的 `result`。连接由 `connection.ts` 管，这里只通过传进来的 `send` 发消息。
 *
 * 不走任务的事件发件箱。事件只发不等回复，断线后一律补发；调用要等一条按 `callId` 对应的回复，
 * 而且一旦放弃（超时、任务被停止）就不能再补发，否则模型已经被告知失败，server 却又执行了一次。
 *
 * 断线时不立即失败：连接不可用就先不发，重新连上后由 `resend` 把还在等的调用全部再发一遍，包括断线前已经发出的。
 * server 按 `callId` 去重，同一次调用只执行一次，重发拿回的是同一个结果。如果断线就让模型重试，
 * 新的调用是新的 `callId`，已经执行过的创建会再执行一遍。
 */
import { randomUUID } from "node:crypto";
import type { Call, CallArgs, CallTool, JobMcpTool, Result, ResultImage } from "@minibot/protocol";

/**
 * server 回的成功结果：给模型看的文字，和一起交给模型的图片（连接工具可能返回图片）；
 * `mcpTools` 是 `mcp` 改动了连接之后这个 Bot 现在能用的全部连接工具。
 */
export type CallOutcome = {
  content: string;
  images?: ResultImage[];
  mcpTools?: JobMcpTool[];
  deviceFile?: NonNullable<Extract<Result, { ok: true }>["deviceFile"]>;
};

// 一次调用最多等多久（毫秒），从发起开始算，断线等重连的时间也算在内。runner 重连的间隔最长 30 秒，这个时间够重连一次。
const CALL_TIMEOUT_MS = 60_000;
// 连接工具的调用由 server 去调外部服务，server 最多等 5 分钟（PRD X-6）；这里多等 30 秒，好收到 server 给的原因。
const LONG_TIMEOUTS: Partial<Record<CallTool, number>> = {
  mcp_tool: 5 * 60_000 + 30_000,
  // 其他 Bot 可能要完成多轮请求。调用结束前结果会沿原连接返回。
  delegate_task: 30 * 60_000,
  device: 7 * 60_000,
};

// `sent` 表示这条 `call` 至少有一次交给了可用的连接；`finish` 结束等待并清理，只会生效一次。
type Pending = { msg: Call; sent: boolean; finish(outcome: Result | Error): void };

/**
 * 创建一张记着「还在等结果的调用」的表，一个 runner 进程一张，所有任务共用。
 * @param send 把 `call` 发给 server；连接可用并且已经发出时返回 `true`，否则返回 `false`，不抛错
 * @param timeoutMs 一次调用最多等多久，测试里用来缩短等待；`mcp_tool` 另有更长的上限（`longTimeouts`）
 * @param longTimeouts 个别种类的上限，测试里用来缩短等待
 */
export function createCalls(
  send: (msg: Call) => boolean,
  timeoutMs = CALL_TIMEOUT_MS,
  longTimeouts = LONG_TIMEOUTS,
  cancel?: (jobId: string, callId: string) => void,
) {
  const pending = new Map<string, Pending>();

  return {
    /**
     * 请 server 执行一次调用。
     * @param tool 工具的种类，`args` 是它的参数（`CallArgs[tool]`）
     * @returns server 回的内容
     * @throws server 回了失败（错误信息是 server 给的原因）；`signal` 被取消；超时。错误信息都是给模型看的文字。
     *   超时分两种：一直没能发出去的肯定没有执行；发出去了却没等到回复的，有没有执行不确定，错误信息里会写明。
     */
    request<T extends CallTool>(
      jobId: string,
      tool: T,
      args: CallArgs[T],
      signal?: AbortSignal,
    ): Promise<CallOutcome> {
      const limit = longTimeouts[tool] ?? timeoutMs;
      const seconds = Math.round(limit / 1000);
      return new Promise((done, fail) => {
        if (signal?.aborted) return fail(new Error("已停止"));
        const entry: Pending = {
          // `tool` 和 `args` 由类型参数绑在一起，拼出来的一定是合法的 `Call`，只是 TypeScript 认不出这种对应。
          msg: { type: "call", jobId, callId: randomUUID(), tool, args } as Call,
          sent: false,
          finish(outcome) {
            pending.delete(entry.msg.callId);
            clearTimeout(timer);
            signal?.removeEventListener("abort", onAbort);
            if (outcome instanceof Error) {
              if (entry.sent && tool === "device") cancel?.(jobId, entry.msg.callId);
              fail(outcome);
            } else if (outcome.ok)
              done({
                content: outcome.content,
                ...(outcome.deviceFile && { deviceFile: outcome.deviceFile }),
                ...(outcome.images && { images: outcome.images }),
                ...(outcome.mcpTools && { mcpTools: outcome.mcpTools }),
              });
            else fail(new Error(outcome.error));
          },
        };
        // 设备审批也要及时失效。失联时服务端另行终止尚未执行的请求。
        const onAbort = () => entry.finish(new Error("已停止"));
        signal?.addEventListener("abort", onAbort, { once: true });
        const timer = setTimeout(
          () =>
            entry.finish(
              new Error(
                entry.sent
                  ? `server 在 ${seconds} 秒内没有回应，不确定这次操作有没有生效。重试之前先查看确认`
                  : `和 server 的连接断开，${seconds} 秒内没有恢复，这次操作没有执行。稍后再试`,
              ),
            ),
          limit,
        );
        pending.set(entry.msg.callId, entry);
        entry.sent = send(entry.msg);
      });
    },

    /** 收到 server 的 `result`。找不到对应的调用（已经超时或被停止）时什么都不做。 */
    settle(result: Result) {
      pending.get(result.callId)?.finish(result);
    },

    /** 连接重新可用（收到 `welcome`）后调用：把还在等结果的调用再发一遍。 */
    resend() {
      for (const entry of pending.values()) entry.sent = send(entry.msg) || entry.sent;
    },
  };
}

/** `createCalls` 建的表：`request` 发起调用，`settle` 交回 server 的结果，`resend` 在重新连上后重发。 */
export type Calls = ReturnType<typeof createCalls>;
