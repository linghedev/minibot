/**
 * 每个执行器按需启动一个 workerd。启动配置和分派代码都来自项目，应用只能作为数据交给
 * 动态加载器。子进程挂起时由 Node 终止它，下一次请求再启动，避免重放已产生副作用的调用。
 */
import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { request } from "node:http";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { AppError } from "#core/errors.ts";
import { createRuntimeChannel } from "./channel.ts";
import { DISPATCHER_MODULE, WORKERD_CONFIG } from "./dispatcher.ts";
import type { AppRuntime, RuntimeInput } from "./runtime.ts";

const require = createRequire(import.meta.url);
const IDLE_MS = 60_000;
const REQUEST_MS = 30_000;
const MAX_REQUESTS = 16;
const unavailable = () => new AppError("conflict", "本地应用执行器不可用");
const timedOut = () => new AppError("conflict", "应用执行超时");

function responds(socketPath: string) {
  return new Promise<boolean>((resolve) => {
    const ping = request(
      { method: "HEAD", socketPath, agent: false, signal: AbortSignal.timeout(1_500) },
      (response) => {
        response.resume();
        resolve(response.statusCode === 204);
      },
    );
    ping.on("error", () => resolve(false));
    ping.end();
  });
}

async function start(onExit: () => void) {
  const dir = await mkdtemp(join(tmpdir(), "mb-app-"));
  const socket = join(dir, "run.sock");
  const channel = createRuntimeChannel();
  let processHandle: ChildProcess | undefined;
  let exited: Promise<void> | undefined;
  let watchdog: NodeJS.Timeout | undefined;
  let stalled = false;

  function kill() {
    if (
      processHandle &&
      !processHandle.killed &&
      processHandle.exitCode === null &&
      !processHandle.signalCode
    )
      processHandle.kill("SIGKILL");
  }

  async function close() {
    clearInterval(watchdog);
    kill();
    await exited;
    process.removeListener("exit", kill);
    const stopped = new Promise<void>((resolve) => channel.server.close(() => resolve()));
    channel.server.closeAllConnections();
    await stopped;
    await rm(dir, { recursive: true, force: true });
  }

  try {
    await writeFile(join(dir, "main.capnp"), WORKERD_CONFIG, { mode: 0o600 });
    await writeFile(join(dir, "dispatcher.js"), DISPATCHER_MODULE, { mode: 0o600 });
    channel.server.listen(join(dir, "rpc.sock"));
    await once(channel.server, "listening");
    channel.server.on("error", kill);

    // npm 包按平台选二进制。只在真正启动时才解析，不从 PATH 查找同名程序。
    const binary: string = require("workerd").default;
    const child = spawn(binary, ["serve", "--experimental", "--control-fd=3", "main.capnp"], {
      cwd: dir,
      env: {},
      stdio: ["ignore", "ignore", "ignore", "pipe"],
    });
    processHandle = child;
    process.once("exit", kill);
    exited = new Promise((resolve) =>
      child.once("close", () => {
        resolve();
        onExit();
      }),
    );
    // 配置只声明一个监听套接字，控制描述符第一次写入就表示它已就绪。
    const ready = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.once("close", () => reject(unavailable()));
      child.stdio[3]?.once("data", () => resolve());
      child.stdio[3]?.on("error", reject);
    });
    const timer = setTimeout(kill, 8_000);
    try {
      await ready;
    } finally {
      clearTimeout(timer);
    }

    // 本地 workerd 的 cpuMs 不能中断同步死循环。只有分派模块也停止响应时才回收整个进程，
    // 等待数据库、模型等异步调用的应用仍按各自的请求时限处理。
    watchdog = setInterval(async () => {
      if (!(await responds(socket)) && !child.killed) {
        stalled = true;
        kill();
      }
    }, 2_000).unref();

    return {
      close,
      run: (input: RuntimeInput, signal: AbortSignal) => channel.run(socket, input, signal),
      healthy: () => !child.killed && responds(socket),
      stalled: () => stalled,
    };
  } catch {
    await close();
    throw unavailable();
  }
}

/** 首次请求启动，空闲一分钟退出。每次请求单独加载传入版本，执行器不保留应用源码或全局变量。 */
export function createWorkerdRuntime(): AppRuntime {
  const pending = new Map<AbortController, string>();
  let current: ReturnType<typeof start> | undefined;
  let stopping = Promise.resolve();
  let idle: NodeJS.Timeout | undefined;
  let closed = false;

  function stop() {
    clearTimeout(idle);
    if (current) {
      stopping = current.then(
        (engine) => engine.close(),
        () => undefined,
      );
      current = undefined;
    }
    return stopping;
  }

  function open() {
    if (!current) {
      const starting = stopping.then(() =>
        start(() => {
          if (current === starting) void stop();
        }),
      );
      current = starting;
      void starting.catch(() => {
        if (current === starting) current = undefined;
      });
    }
    return current;
  }

  return {
    async ready() {
      if (closed) throw unavailable();
      clearTimeout(idle);
      try {
        const engine = await open();
        if (!(await engine.healthy())) throw unavailable();
      } finally {
        if (!closed && !pending.size && current) {
          clearTimeout(idle);
          idle = setTimeout(stop, IDLE_MS).unref();
        }
      }
    },
    async run(input) {
      if (closed) throw unavailable();
      if (Buffer.byteLength(input.code) > 2 * 1024 * 1024)
        throw new AppError("too-large", "后端代码不能超过 2 MB");
      if (pending.size >= MAX_REQUESTS) throw new AppError("too-many", "同时运行的应用请求过多");
      input.request.signal.throwIfAborted();
      clearTimeout(idle);
      const cancel = new AbortController();
      pending.set(cancel, input.appId);
      const deadline = AbortSignal.timeout(REQUEST_MS);
      const signal = AbortSignal.any([input.request.signal, cancel.signal, deadline]);
      const starting = open();
      try {
        const engine = await starting;
        try {
          return await engine.run(input, signal);
        } catch (error) {
          if (deadline.aborted) throw timedOut();
          signal.throwIfAborted();
          if (error instanceof AppError) throw error;
          // 一个应用的 HTTP 流中断时，其他请求可能还在正常执行。
          if (!(await engine.healthy()) && current === starting) await stop();
          throw engine.stalled() ? timedOut() : unavailable();
        }
      } finally {
        pending.delete(cancel);
        if (!closed && !pending.size && current) idle = setTimeout(stop, IDLE_MS).unref();
      }
    },

    async evict(appId) {
      for (const [cancel, id] of pending)
        if (appId === id) cancel.abort(new AppError("gone", "应用已移除"));
    },

    close() {
      closed = true;
      for (const cancel of pending.keys()) cancel.abort(unavailable());
      return stop();
    },
  };
}
