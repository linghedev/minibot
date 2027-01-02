/**
 * `bash` 工具：以 runner 所在账号的权限在本机直接执行命令，工作目录是 Bot 的工作区。macOS 和 Linux 行为相同。
 * 命令启动的后台进程在命令正常结束后继续运行，停止和超时会结束整个进程组。
 */
import { spawn } from "node:child_process";
import { prepareWorkspace } from "#machine/workspace.ts";
import type { ToolDef } from "./shared.ts";

const OUTPUT_BYTES = 2 * 1024 * 1024;
const HEAD_BYTES = Math.floor(OUTPUT_BYTES / 3);
const DEFAULT_TIMEOUT = 120;
const MAX_TIMEOUT = 3600;
const BACKGROUND_GRACE_MS = 250;

// runner 自己的设置可能含密钥，不传给命令。
function commandEnv(): NodeJS.ProcessEnv {
  return Object.fromEntries(
    Object.entries(process.env).filter(([name]) => !name.startsWith("MINIBOT_")),
  );
}

function run(command: string, cwd: string, seconds: number, signal?: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    // detached 让命令自成一个进程组，停止时能连同它启动的子进程一起结束。
    const child = spawn("bash", ["-lc", command], {
      cwd,
      env: commandEnv(),
      detached: true,
      stdio: ["ignore", "pipe", "pipe"],
    });
    // 只留开头和最近的输出，命令输出再多也不会占满内存。
    const head: Buffer[] = [];
    let kept = 0;
    let tail = Buffer.alloc(0);
    let dropped = 0;
    function collect(chunk: Buffer) {
      const take = Math.min(chunk.length, HEAD_BYTES - kept);
      if (take) {
        head.push(chunk.subarray(0, take));
        kept += take;
      }
      if (take === chunk.length) return;
      const output = Buffer.concat([tail, chunk.subarray(take)]);
      const skip = Math.max(0, output.length - (OUTPUT_BYTES - HEAD_BYTES));
      dropped += skip;
      tail = output.subarray(skip);
    }
    child.stdout.on("data", collect);
    child.stderr.on("data", collect);

    let reason = "";
    function stop(why: string) {
      reason ||= why;
      if (child.pid === undefined) return;
      try {
        process.kill(-child.pid, "SIGKILL");
      } catch {
        // 进程组已经退出。
      }
    }
    const onAbort = () => stop("已停止");
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(() => stop(`超时（${seconds} 秒）`), seconds * 1000);
    let grace: NodeJS.Timeout | undefined;
    function finish() {
      clearTimeout(timer);
      clearTimeout(grace);
      signal?.removeEventListener("abort", onAbort);
    }
    child.once("exit", () => {
      clearTimeout(timer);
      // 后台进程可能还占着输出管道，不关掉就等不到 close。
      grace = setTimeout(() => {
        child.stdout.destroy();
        child.stderr.destroy();
      }, BACKGROUND_GRACE_MS);
    });
    child.once("error", (error) => {
      finish();
      reject(error);
    });
    child.once("close", (code, exitSignal) => {
      finish();
      const omitted = dropped ? `\n…（省略 ${dropped} 个字节）…\n` : "";
      const output = Buffer.concat(head).toString() + omitted + tail.toString();
      if (reason) reject(new Error(`${output}\n\n命令${reason}`.trim()));
      else if (code !== 0)
        reject(new Error(`${output.trim()}\n\n退出码 ${code ?? exitSignal}`.trim()));
      else resolve(output || "（没有输出）");
    });
  });
}

/** 退出码不为 0、超时和被停止时抛错，错误信息带着已有的输出。 */
export function bashTool(botId: string): ToolDef {
  return {
    name: "bash",
    description:
      "在工作环境这台机器上用 bash 执行命令，工作目录是 Bot 工作区。返回标准输出和标准错误，过长时只保留开头和结尾。退出码不为 0 时算失败。要留在后台的进程用 & 启动，并把输出重定向到文件。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "要执行的命令" },
        timeout: {
          type: "number",
          description: `超时秒数，默认 ${DEFAULT_TIMEOUT}，最多 ${MAX_TIMEOUT}`,
        },
      },
      required: ["command"],
    },
    // 同一轮里先写文件再执行时，要等前面的工具做完。
    policy: { execution: "sequential", replay: "never", visibility: "public" },
    async execute(params, signal) {
      const { work } = await prepareWorkspace(botId);
      signal?.throwIfAborted();
      const timeout = Number(params.timeout);
      const seconds = timeout > 0 ? Math.min(timeout, MAX_TIMEOUT) : DEFAULT_TIMEOUT;
      return run(String(params.command), work, seconds, signal);
    },
  };
}
