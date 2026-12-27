/**
 * 在可信的 macOS 手段可用时才启动隔离子进程。Seatbelt 拒绝派生进程，所以取消时只需结束启动的这一个进程。
 */
import { spawn } from "node:child_process";
import { accessSync, constants } from "node:fs";
import { join } from "node:path";

const SANDBOX = "/usr/bin/sandbox-exec";
const PERL = "/usr/bin/perl";

/** 当前进程是否可以尝试启用隔离。启动或策略校验失败时由工具直接报错。 */
export function workspaceIsolationAvailable(): boolean {
  if (process.platform !== "darwin" || !process.getuid?.() || !process.geteuid?.()) return false;
  try {
    accessSync(SANDBOX, constants.X_OK);
    accessSync(PERL, constants.X_OK);
    return true;
  } catch {
    return false;
  }
}

/** 缺少受支持的系统隔离时给模型的说明。 */
export const WORKSPACE_UNAVAILABLE = "当前工作环境没有可用的系统隔离，文件和命令工具不可用";

/** 为 Seatbelt 生成路径过滤器，路径通过参数传入，不拼进策略源码。 */
export function sandboxPaths(kind: "literal" | "subpath", paths: readonly string[], offset = 0) {
  return paths.map((_, index) => `(${kind} (param "PATH_${kind}_${offset + index}"))`).join(" ");
}

/** 启动参数只接受可信调用方生成的策略、可执行路径和工作目录。外部数据仅交给已隔离的进程。 */
export async function runSandboxProcess(options: {
  profile: string;
  literals: readonly string[];
  subpaths: readonly string[];
  program: string;
  args: string[];
  cwd: string;
  input?: string;
  outputBytes: number;
  timeoutMs: number;
  keepOutputTail?: boolean;
  signal?: AbortSignal | undefined;
}): Promise<string> {
  if (!workspaceIsolationAvailable()) throw new Error(WORKSPACE_UNAVAILABLE);
  options.signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    const { literals, subpaths, cwd, signal } = options;
    const parameters = [
      ...literals.flatMap((value, i) => ["-D", `PATH_literal_${i}=${value}`]),
      ...subpaths.flatMap((value, i) => ["-D", `PATH_subpath_${i}=${value}`]),
    ];
    const child = spawn(
      SANDBOX,
      ["-p", options.profile, ...parameters, options.program, ...options.args],
      {
        cwd,
        env: { HOME: cwd, PATH: "/usr/bin:/bin", LC_ALL: "C", TMPDIR: join(cwd, ".tmp") },
        detached: true,
        stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      },
    );
    let reason = "";
    const head: Buffer[] = [];
    let kept = 0;
    let tail = Buffer.alloc(0);
    let dropped = 0;
    const stop = (message: string) => {
      reason ||= message;
      child.kill("SIGKILL");
    };
    function collect(chunk: Buffer) {
      const headMax = options.keepOutputTail
        ? Math.floor(options.outputBytes / 3)
        : options.outputBytes;
      const take = Math.min(chunk.length, headMax - kept);
      if (take) {
        head.push(chunk.subarray(0, take));
        kept += take;
      }
      const rest = chunk.subarray(take);
      if (!rest.length) return;
      if (!options.keepOutputTail) {
        stop("输出超过上限");
        return;
      }
      const output = Buffer.concat([tail, rest]);
      const skip = Math.max(0, output.length - (options.outputBytes - headMax));
      dropped += skip;
      tail = output.subarray(skip);
    }
    child.stdout!.on("data", collect);
    child.stderr!.on("data", collect);
    child.stdin?.on("error", () => {
      // 子进程先退出时输入管道会关闭，退出事件提供实际原因。
    });
    child.stdin?.end(options.input);
    const onAbort = () => stop("已停止");
    signal?.addEventListener("abort", onAbort, { once: true });
    if (signal?.aborted) onAbort();
    const timer = setTimeout(() => stop("超时"), options.timeoutMs);
    child.once("error", reject);
    child.once("close", (code, exitSignal) => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", onAbort);
      const omitted = dropped ? `\n…（省略 ${dropped} 个字节）…\n` : "";
      const output = Buffer.concat(head, kept).toString() + omitted + tail.toString();
      if (reason)
        reject(new Error(`隔离进程${reason}${options.keepOutputTail ? "\n" + output : ""}`));
      else if (code !== 0)
        reject(new Error(`${output.trim()}\n退出码 ${code ?? exitSignal}`.trim()));
      else resolve(output);
    });
  });
}
