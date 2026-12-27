/**
 * server 进程里和各个 MCP 服务的连接（D5）。去连、断开、自动重连、定时 ping，
 * 以及经已连上的连接调用一个工具。和 MCP 服务说话的客户端在 `mcp-client.ts`；连接的设置和凭证从库里读（`connections.repository.ts`）。
 *
 * 几个不明显的选择：
 * - 是否连上、出错原因、工具的参数定义只在进程里（`live`），不落库，和机器是否在线一样；表里的 `tools` 只是最近一次连上时的名称和说明，
 *   给网页在断开、停用时也能显示。
 * - 值里的 `${secret:…}` 只在去连的那一刻展开；展开出来的值记在这条连接的 `hidden` 里，报错和工具结果交出去之前先抹掉。
 * - 每次去连都给这条连接换一个新的代号（`gen`）：改设置、填凭证、重连同时发生时，只有最后一次的结果算数，旧的连上了也立刻断开。
 * - 连上之后断开（定时 `ping` 不通、调用时连不上）按 1～60 秒退避自动重连；连不上也一样重试，
 *   只有缺凭证、停用、服务返回重定向、鉴权失败这几种不重试，等设置或凭证变了（或 `reconnect`）再连。
 *   鉴权失败不重试：凭证填错或失效时每分钟再试一次也不会好，还可能让服务把这个令牌限流或锁住。
 */
import { validateHeaderValue } from "node:http";
import type { ConnectionStatus, ConnectionTransport } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import {
  type ConnectionRow,
  findConnection,
  listEnabledIds,
  saveTools,
  secretValues,
} from "./connections.repository.ts";
import {
  connectHttp,
  McpAuthError,
  type McpCallResult,
  type McpClient,
  McpSettingsError,
  type McpToolInfo,
} from "./mcp-client.ts";
import { checkTransport, expand, sameTransport, scrub, secretRefs, statusText } from "./rules.ts";

// 握手和取工具清单最多等多久；`mcp` 的 add 等动作会等这次去连的结果，所以要比 runner 等 `result` 的 60 秒短。
const CONNECT_TIMEOUT_MS = 30_000;
// 一次连接工具的调用最多等多久（PRD X-6）。runner 那边比它多等一会儿，好收到这里给的原因。
const TOOL_CALL_TIMEOUT_MS = 5 * 60_000;
const PING_INTERVAL_MS = 30_000;
const PING_TIMEOUT_MS = 10_000;
const RETRY_MIN_MS = 1000;
const RETRY_MAX_MS = 60_000;

type Live = {
  status: ConnectionStatus;
  error?: string | undefined;
  /** 还缺的凭证（`waiting` 时）。 */
  missing: string[];
  client?: McpClient | undefined;
  pending?: AbortController | undefined;
  transport?: ConnectionTransport | undefined;
  tools: McpToolInfo[];
  hidden: Set<string>;
  /** 最近一次去连时的名称，只用来写日志。 */
  name?: string;
  gen: number;
  attempt: number;
  retry?: NodeJS.Timeout | undefined;
  ping?: NodeJS.Timeout | undefined;
};

/** 一次去连的结果，写进工具结果和 `secret-filled` 那一行。`missing` 是还缺的凭证，`error` 是出错的原因（凭证已抹掉）。 */
export type Outcome = {
  status: ConnectionStatus;
  tools: number;
  missing: string[];
  error?: string;
};

/** 一条连接现在的状态：进程里的状态，按库里是否停用、凭证填没填齐修正过。 */
export type ConnectionState = { status: ConnectionStatus; error?: string; missing: string[] };

/** 进程里的连接，见 `createPool`。 */
export type Pool = ReturnType<typeof createPool>;

function settingsError(row: ConnectionRow): string | undefined {
  try {
    checkTransport({ url: row.url, headers: row.headers });
    return undefined;
  } catch (error) {
    return (error as Error).message;
  }
}

/**
 * 创建进程里的连接。一个 server 进程只建一个（`app.ts`）；`start` 之后才会去连库里的连接，`close` 断开全部。
 * @param deps `events` 发 `changed: connections`
 */
export function createPool({ db, events }: { db: Db; events: Events }) {
  const live = new Map<string, Live>();
  let stopped = false;

  const changed = () => events.publish({ type: "changed", resource: "connections" });

  function stateOf(id: string): Live {
    let state = live.get(id);
    if (!state) {
      state = {
        status: "connecting",
        missing: [],
        tools: [],
        hidden: new Set(),
        gen: 0,
        attempt: 0,
      };
      live.set(id, state);
    }
    return state;
  }

  function clearTimers(state: Live) {
    clearTimeout(state.retry);
    clearInterval(state.ping);
    state.retry = undefined;
    state.ping = undefined;
  }

  // 断开进程里的连接（不改状态）。关闭出的错只打印：它发生在定时器和事件回调里。
  function drop(state: Live) {
    clearTimers(state);
    state.pending?.abort();
    state.pending = undefined;
    const client = state.client;
    state.client = undefined;
    if (client)
      void client.close().catch((error: unknown) => console.error("断开连接出错：", error));
  }

  function set(state: Live, status: ConnectionStatus, error?: string, missing: string[] = []) {
    state.status = status;
    state.error = error;
    state.missing = missing;
    changed();
  }

  function retryLater(id: string, state: Live, gen: number) {
    if (stopped) return;
    const delay = Math.min(RETRY_MAX_MS, RETRY_MIN_MS * 2 ** state.attempt);
    state.attempt += 1;
    state.retry = setTimeout(() => {
      if (state.gen === gen) void connect(id);
    }, delay);
    state.retry.unref();
  }

  // 连上之后断开了：标成出错，退避重连。`gen` 不是当前的说明已经有新的一次去连，不管它。
  function lost(id: string, gen: number, error: Error) {
    const state = live.get(id);
    if (!state || state.gen !== gen || state.status !== "connected") return;
    drop(state);
    const text = scrub(error.message, state.hidden);
    console.log(`连接 ${state.name ?? id} 断开了：${text}`);
    set(state, "error", `连接断开：${text}`);
    if (!(error instanceof McpSettingsError || error instanceof McpAuthError))
      retryLater(id, state, gen);
  }

  async function keepTools(row: ConnectionRow, tools: McpToolInfo[]) {
    const list = tools.map((t) => ({
      name: t.name,
      ...(t.description && { description: t.description }),
    }));
    if (JSON.stringify(list) === JSON.stringify(row.tools)) return;
    await saveTools(db, row.id, list);
  }

  function outcomeOf(state: Live): Outcome {
    return {
      status: state.status,
      tools: state.tools.length,
      missing: state.missing,
      ...(state.error && { error: state.error }),
    };
  }

  /**
   * 按库里现在的设置（重新）去连一条连接，等到有结果。停用的断开，缺凭证的断开并标成等待凭证。
   * 连接已经被删时断开并从进程里去掉，返回 `undefined`。
   */
  async function connect(id: string): Promise<Outcome | undefined> {
    const state = stateOf(id);
    const gen = ++state.gen;
    drop(state);
    if (stopped) return outcomeOf(state);
    const row = await findConnection(db, id);
    if (state.gen !== gen) return outcomeOf(state);
    if (!row) {
      live.delete(id);
      changed();
      return undefined;
    }
    if (!row.enabled) {
      set(state, "disabled");
      return outcomeOf(state);
    }
    const invalid = settingsError(row);
    if (invalid) {
      set(state, "error", invalid);
      return outcomeOf(state);
    }
    if (!state.transport || !sameTransport(state.transport, row)) state.tools = [];
    state.transport = { url: row.url, headers: row.headers };
    const secrets = await secretValues(db, id);
    if (state.gen !== gen) return outcomeOf(state);
    const missing = secretRefs(row.headers).filter((name) => !secrets.has(name));
    if (missing.length > 0) {
      set(state, "waiting", undefined, missing);
      return outcomeOf(state);
    }
    const hidden = new Set<string>();
    state.name = row.name;
    set(state, "connecting");
    const pending = new AbortController();
    state.pending = pending;
    try {
      const headers = Object.fromEntries(
        Object.entries(row.headers).map(([name, template]) => {
          const value = expand(template, secrets, hidden);
          if (value) hidden.add(value);
          if (name.toLowerCase() === "authorization") {
            const credential = value.replace(/^(?:basic|bearer) +/i, "");
            if (credential) hidden.add(credential);
          }
          try {
            validateHeaderValue(name, value);
          } catch {
            throw new McpSettingsError(`请求头 ${name} 的值不符合 HTTP 格式，请检查连接或凭证`);
          }
          return [name, value];
        }),
      );
      for (const value of new URL(row.url).searchParams.values()) if (value) hidden.add(value);
      const client = await connectHttp(row.url, headers, {
        timeoutMs: CONNECT_TIMEOUT_MS,
        signal: pending.signal,
        hidden,
      });
      if (state.gen !== gen || stopped) {
        await client.close();
        return outcomeOf(state);
      }
      state.client = client;
      state.hidden = hidden;
      state.tools = client.tools;
      state.attempt = 0;
      state.ping = setInterval(() => {
        client.ping(PING_TIMEOUT_MS).catch((error: Error) => lost(id, gen, error));
      }, PING_INTERVAL_MS);
      state.ping.unref();
      set(state, "connected");
      await keepTools(row, client.tools).catch((error: unknown) =>
        console.error(`保存连接 ${row.name} 的工具清单失败：`, error),
      );
      if (state.gen === gen)
        console.log(`连接 ${row.name} 已连上，提供 ${client.tools.length} 个工具`);
    } catch (error) {
      if (state.gen !== gen) return outcomeOf(state);
      const reason = scrub((error as Error).message, hidden);
      console.log(`连接 ${row.name} 连不上：${reason}`);
      if (error instanceof McpAuthError) {
        set(state, "error", `${reason}。凭证不对或已失效，不再自动重连：换了凭证或设置后再连`);
        return outcomeOf(state);
      }
      set(state, "error", reason);
      // 服务返回重定向这类要改了地址才有用的，不重试，等设置变了再连。
      if (!(error instanceof McpSettingsError)) retryLater(id, state, gen);
    } finally {
      if (state.pending === pending) state.pending = undefined;
    }
    return outcomeOf(state);
  }

  return {
    connect,

    /** 一条连接现在的去连结果，不去连。进程里还没有这条连接时把它记成「正在连接」。 */
    outcome(id: string): Outcome {
      return outcomeOf(stateOf(id));
    },

    /**
     * 断开一条连接并从进程里去掉（连接被删了），之后它旧的去连结果不再算数。
     * @returns 进程里原来有没有这条连接
     */
    forget(id: string): boolean {
      const state = live.get(id);
      if (!state) return false;
      state.gen += 1;
      drop(state);
      live.delete(id);
      return true;
    },

    /** 进程里有的全部连接的 id。 */
    ids(): string[] {
      return [...live.keys()];
    },

    /**
     * 一条连接现在的状态：停用的是 `disabled`，凭证没填齐的是 `waiting`（带上还缺的），否则看进程里的；
     * 进程里还没有、或者进程里的状态已经过时（等待凭证、停用）的算「正在连接」。
     * @param filled 这条连接填过的凭证名称
     */
    stateOf(row: ConnectionRow, filled: string[]): ConnectionState {
      if (!row.enabled) return { status: "disabled", missing: [] };
      const invalid = settingsError(row);
      if (invalid) return { status: "error", error: invalid, missing: [] };
      const missing = secretRefs(row.headers).filter((n) => !filled.includes(n));
      if (missing.length) return { status: "waiting", missing };
      const state = live.get(row.id);
      if (
        !state ||
        !state.transport ||
        !sameTransport(state.transport, row) ||
        state.status === "waiting" ||
        state.status === "disabled"
      )
        return { status: "connecting", missing: [] };
      return { status: state.status, ...(state.error && { error: state.error }), missing: [] };
    },

    /** 已连上的连接提供的工具；没连上时是 `undefined`。 */
    tools(row: ConnectionRow): McpToolInfo[] | undefined {
      const state = live.get(row.id);
      return row.enabled &&
        state?.status === "connected" &&
        state.client &&
        state.transport &&
        sameTransport(state.transport, row)
        ? state.tools
        : undefined;
    },

    /** 当前进程通过受限连接拿到并检查过的工具。断线后仍可以展示。 */
    listedTools(row: ConnectionRow): McpToolInfo[] {
      const state = live.get(row.id);
      return state?.transport && sameTransport(state.transport, row) ? state.tools : [];
    },

    /**
     * 经一条已连上的连接调用它提供的一个工具，最多等 5 分钟（PRD X-6）。调用时连不上、会话已失效的，把这条连接标成断开并退避重连。
     * @param row 调用前按当前任务权限查到的连接
     * @param tool 任务清单上的工具原名
     * @returns MCP 服务的结果，和要从结果里抹掉的凭证
     * @throws 连接没连上（或已删除）、调用失败、超时时抛 `AppError("conflict", …)`，原因给模型看（凭证已抹掉）
     */
    async call(
      row: ConnectionRow,
      tool: string,
      args: Record<string, unknown>,
    ): Promise<{ result: McpCallResult; hidden: ReadonlySet<string> }> {
      const state = live.get(row.id);
      const client = state?.client;
      if (
        !state ||
        !client ||
        !row.enabled ||
        state.status !== "connected" ||
        !state.transport ||
        !sameTransport(state.transport, row)
      )
        throw new AppError(
          "conflict",
          `连接 ${row.name} 现在没有连上（${state ? statusText(state) : "正在连接"}），用 mcp 的 list 看它的状态`,
        );
      if (!state.tools.some((entry) => entry.name === tool))
        throw new AppError("not-found", `连接 ${row.name} 已不再提供工具 ${tool}`);
      const { gen, hidden } = state;
      try {
        const result = await client.call(tool, args, TOOL_CALL_TIMEOUT_MS);
        if (state.client !== client) throw new AppError("conflict", "连接已经更改或断开");
        return { result, hidden };
      } catch (error) {
        const failure = error as Error;
        const reason = scrub(failure.message, hidden);
        if (
          error instanceof McpSettingsError ||
          error instanceof McpAuthError ||
          /^(连不上|MCP 服务的会话已失效)/.test(failure.message)
        )
          lost(row.id, gen, failure);
        throw new AppError("conflict", `调用 ${row.name} 的 ${tool} 失败：${reason}`);
      }
    },

    /** server 启动时调用一次：去连库里全部启用的连接，不等结果。 */
    async start(): Promise<void> {
      for (const id of await listEnabledIds(db)) void connect(id);
    },

    /** 断开全部连接，之后不再重连。进程退出前、测试结束时调用。 */
    async close(): Promise<void> {
      stopped = true;
      const closing: Promise<void>[] = [];
      for (const state of live.values()) {
        state.gen += 1;
        clearTimers(state);
        state.pending?.abort();
        // 关闭时出的错不影响退出：连接已经不在了。
        if (state.client) closing.push(state.client.close().catch(() => {}));
        state.client = undefined;
      }
      await Promise.all(closing);
    },
  };
}
