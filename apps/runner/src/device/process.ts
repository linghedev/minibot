/** 设备只启动固定系统程序。子进程使用独立环境，取消时直接终止当前进程。 */
import { execFile } from "node:child_process";
import { DEVICE_FILE_MAX } from "@minibot/protocol";
import { deviceWorker } from "./worker.ts";

const sandbox = "/usr/bin/sandbox-exec";
const commandProfile = [
  "(version 1)",
  "(deny default)",
  '(allow process-exec (literal (param "EXE")))',
  '(allow file-read* (literal "/") (literal (param "EXE")) (subpath "/usr/lib"))',
  '(allow file-read-metadata (literal (param "TARGET")))',
  '(allow sysctl-read (sysctl-name "hw.machine"))',
  "(deny process-fork)",
  "(deny network*)",
].join("\n");

function run(
  file: string,
  args: string[],
  input: string,
  signal: AbortSignal,
  cwd?: string,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        cwd,
        env: { LANG: "C.UTF-8" },
        killSignal: "SIGKILL",
        maxBuffer: Math.ceil(DEVICE_FILE_MAX * 1.4) + 8192,
        signal,
        timeout: 10_000,
      },
      (error, stdout) => (error ? reject(error) : resolve(stdout)),
    );
    child.stdin?.on("error", () => {
      // 子进程可能在写完参数前被取消，退出状态由 execFile 报告。
    });
    child.stdin?.end(input);
  });
}

/** 运行固定文件执行器。参数不进进程命令行，错误原文不传出设备。 */
export async function runWorker(
  input: { phase: string; action?: string; root: string; [name: string]: unknown },
  signal: AbortSignal,
): Promise<unknown> {
  const stdout = await run(
    "/usr/bin/ruby",
    ["--disable=gems", "-e", deviceWorker],
    JSON.stringify({ ...input, commandProfile }),
    signal,
  );
  if (input.phase === "execute" && input.action === "command" && !stdout.startsWith("{"))
    return { stdout };
  return JSON.parse(stdout) as unknown;
}

/** 仅运行固定系统程序，不继承设备凭证、输入或网络权限。 */
export async function runDeviceCommand(cwd: string, signal: AbortSignal): Promise<void> {
  await run(
    sandbox,
    ["-D", "EXE=/usr/bin/true", "-D", "TARGET=" + cwd, "-p", commandProfile, "/usr/bin/true"],
    "",
    signal,
    cwd,
  );
}
