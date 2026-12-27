/**
 * 本地运行时从调用方提供的绝对路径启动程序。标准输出和标准错误共用字节预算，错误只报告本地生成的原因。
 * 每个子进程有独立的进程组，结束时清理仍在组内的后代。
 */
import { spawn } from "node:child_process";
import { addAbortListener } from "node:events";
import { isAbsolute } from "node:path";

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;
const CLOSE_GRACE_MS = 250;

/** 程序、参数、工作目录与环境都由可信调用方选定。maxBytes 限制整个进程的标准输出和标准错误之和。 */
export type ProcessOptions = {
  command: string;
  args: readonly string[];
  cwd: string;
  env: Readonly<Record<string, string>>;
  timeoutMs?: number | undefined;
  maxBytes?: number | undefined;
};

/** 给同目录的 stdio 客户端使用。done 等待子进程和管道关闭，正常退出时返回 undefined。 */
export function startProcess(
  options: ProcessOptions,
  readStdout: (chunk: Buffer) => void,
  endStdout?: () => void,
) {
  if (process.platform !== "darwin" && process.platform !== "linux")
    throw new Error("本地运行时需要支持进程组的 macOS 或 Linux");
  if (!isAbsolute(options.command)) throw new Error("本地程序必须使用绝对路径");
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  if (!Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || timeoutMs > 2_147_483_647)
    throw new Error("本地进程的超时设置无效");
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new Error("本地进程的字节上限无效");

  // Node 会自动传递父进程的覆盖率目录，除非调用方明确提供这个键。
  const env = Object.assign(
    Object.create(null) as Record<string, string | undefined>,
    { NODE_V8_COVERAGE: undefined },
    options.env,
  );
  const child = (() => {
    try {
      return spawn(options.command, options.args, {
        cwd: options.cwd,
        env,
        detached: true,
        shell: false,
        stdio: ["pipe", "pipe", "pipe"],
      });
    } catch {
      throw new Error("无法启动本地进程");
    }
  })();

  let bytes = 0;
  let failure: Error | undefined;
  let closeTimer: NodeJS.Timeout | undefined;
  let closed = false;
  let killed = false;

  function signalGroup(signal: NodeJS.Signals) {
    if (child.pid === undefined) return;
    try {
      process.kill(-child.pid, signal);
    } catch (error) {
      // 进程组可能已随主进程退出，系统也可能已完成清理。
      if ((error as NodeJS.ErrnoException).code === "ESRCH") return;
      failure ??= new Error("无法结束本地进程组");
      if (child.exitCode !== null || child.signalCode !== null) return;
      try {
        child.kill(signal);
      } catch {
        // 进程组和主进程都无法收到信号，保留上面生成的错误。
      }
    }
  }

  function killGroup() {
    if (killed) return;
    killed = true;
    signalGroup("SIGKILL");
  }

  function stop(error?: Error) {
    if (!closed) {
      failure ??= error;
      clearTimeout(closeTimer);
      killGroup();
      child.stdin.destroy();
      child.stdout.destroy();
      child.stderr.destroy();
    }
    return done;
  }

  const done = new Promise<Error | undefined>((resolve) => {
    child.once("close", (code) => {
      closed = true;
      clearTimeout(closeTimer);
      resolve(
        failure ??
          (code === 0
            ? undefined
            : new Error(code === null ? "本地进程异常终止" : `本地进程退出，状态码 ${code}`)),
      );
    });
  });

  function countOutput(chunk: Buffer): boolean {
    bytes += chunk.length;
    if (bytes <= maxBytes) return true;
    void stop(new Error("本地进程输出超过字节上限"));
    return false;
  }

  child.on("error", () => void stop(new Error("无法启动本地进程")));
  // 主进程退出后，仍持有管道的后代会阻止 close 事件到达。
  child.once("exit", killGroup);
  child.stdin.on("error", () => void stop(new Error("无法写入本地进程")));
  child.stdin.once("close", () => {
    if (
      child.exitCode === null &&
      child.signalCode === null &&
      !killed &&
      !child.stdin.writableFinished
    )
      void stop(new Error("本地进程的输入管道提前关闭"));
  });
  child.stdout.on("error", () => void stop(new Error("无法读取本地进程输出")));
  child.stderr.on("error", () => void stop(new Error("无法读取本地进程输出")));
  child.stdout.on("data", (chunk: Buffer) => {
    if (!countOutput(chunk)) return;
    try {
      readStdout(chunk);
    } catch {
      void stop(new Error("无法处理本地进程输出"));
    }
  });
  child.stdout.once("end", () => {
    try {
      endStdout?.();
    } catch {
      void stop(new Error("无法处理本地进程输出"));
    }
  });
  child.stderr.on("data", countOutput);

  function end(input?: string) {
    try {
      child.stdin.end(input);
    } catch {
      void stop(new Error("无法写入本地进程"));
    }
  }

  function write(input: string) {
    if (!child.stdin.writable) throw new Error("本地进程的输入管道已关闭");
    if (child.stdin.writableLength + Buffer.byteLength(input) > maxBytes)
      throw new Error("本地进程待写入的数据超过字节上限");
    try {
      child.stdin.write(input);
    } catch {
      throw new Error("无法写入本地进程");
    }
  }

  function close() {
    if (!closeTimer && !killed && !closed) {
      closeTimer = setTimeout(() => {
        closeTimer = setTimeout(() => void stop(), CLOSE_GRACE_MS);
        signalGroup("SIGTERM");
      }, CLOSE_GRACE_MS);
      end();
    }
    return done;
  }

  return { timeoutMs, maxBytes, done, end, write, stop, close };
}

/** 启动一次性程序并返回其 UTF-8 标准输出。取消、超时和运行失败都会先清理进程，再抛出安全错误。 */
export async function runProcess(
  options: ProcessOptions & { input?: string | undefined; signal?: AbortSignal | undefined },
): Promise<string> {
  const { input, signal } = options;
  if (signal?.aborted) throw new Error("本地进程已取消");
  const chunks: Buffer[] = [];
  const child = startProcess(options, (chunk) => chunks.push(chunk));
  const abort =
    signal && addAbortListener(signal, () => void child.stop(new Error("本地进程已取消")));
  const timer = setTimeout(() => void child.stop(new Error("本地进程执行超时")), child.timeoutMs);
  try {
    if (!signal?.aborted) child.end(input);
    const error = await child.done;
    if (error) throw error;
    return Buffer.concat(chunks).toString("utf8");
  } finally {
    clearTimeout(timer);
    abort?.[Symbol.dispose]();
  }
}
