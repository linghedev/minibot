/** 设备只启动固定系统程序。文件执行器复核目标后直接替换进程，取消时终止同一个进程。 */
import { execFile } from "node:child_process";
import { lstatSync } from "node:fs";
import { dirname, join } from "node:path";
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

const gitPrograms = [
  "/Library/Developer/CommandLineTools/usr/bin/git",
  "/Applications/Xcode.app/Contents/Developer/usr/bin/git",
];

function trustedGit(program: string): boolean {
  try {
    const executable = lstatSync(program);
    if (
      !executable.isFile() ||
      executable.uid !== 0 ||
      (executable.mode & 0o100) === 0 ||
      (executable.mode & 0o6022) !== 0
    )
      return false;
    for (let dir = dirname(program); dir !== "/"; dir = dirname(dir)) {
      const stat = lstatSync(dir);
      if (!stat.isDirectory() || stat.uid !== 0 || (stat.mode & 0o022) !== 0) return false;
    }
    return true;
  } catch {
    // 未安装的工具没有可在隔离环境中直接启动的 Git 二进制文件。
    return false;
  }
}

/** 只选取由 root 控制的 Apple Git，避免运行会经 xcrun 再启动其他程序的 /usr/bin/git。 */
export function deviceGitProgram(): string | undefined {
  if (process.platform !== "darwin" || !process.getuid?.() || !process.geteuid?.()) return;
  return gitPrograms.find(trustedGit);
}

function gitSandbox(root: string, relative: string, op: unknown) {
  const ancestors: string[] = [];
  for (let dir = dirname(join(root, relative)); dir !== "/"; dir = dirname(dir))
    ancestors.push(dir);
  const params = ancestors.flatMap((dir, index) => ["-D", `ANCESTOR_${index}=${dir}`]);
  const metadata = ancestors.map((_, index) => `(literal (param "ANCESTOR_${index}"))`).join(" ");
  const repository = op === "status" ? "TARGET" : "GIT_DIR";
  const profile = `
    (version 1)
    (deny default)
    (allow process-exec (literal (param "EXE")))
    (allow file-read* file-map-executable (literal (param "EXE")) (subpath "/usr/lib"))
    (allow file-read* (literal "/" "/dev/null" (param "TARGET")) (subpath (param "${repository}")))
    (allow file-read-metadata ${metadata})
    (allow file-write-data (literal "/dev/null"))
    (deny process-fork)
    (deny network*)
  `;
  return [...params, "-p", profile];
}

function diagnosticProfile(argv: unknown): string {
  const command = Array.isArray(argv) ? argv.join(" ") : "";
  if (command === "/usr/bin/uname -s")
    return commandProfile + '\n(allow sysctl-read (sysctl-name "kern.ostype"))';
  if (command === "/usr/bin/sw_vers -productVersion")
    return (
      commandProfile +
      '\n(allow file-read* (literal "/System/Library/CoreServices/SystemVersion.plist"))'
    );
  return commandProfile;
}

function run(
  file: string,
  args: string[],
  input: string,
  signal: AbortSignal,
  cwd?: string,
  maxBuffer = Math.ceil(DEVICE_FILE_MAX * 1.4) + 8192,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = execFile(
      file,
      args,
      {
        cwd,
        env: { LANG: "C.UTF-8" },
        killSignal: "SIGKILL",
        maxBuffer,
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
  const executing = input.phase === "execute";
  const command = input.action === "command";
  const git = input.action === "git";
  const stdout = await run(
    "/usr/bin/ruby",
    ["--disable=gems", "-e", deviceWorker],
    JSON.stringify({
      ...input,
      ...(command && { commandProfile: diagnosticProfile(input.argv) }),
      ...(git &&
        executing && {
          gitSandbox: gitSandbox(input.root, String(input.relative), input.op),
        }),
    }),
    signal,
    undefined,
    executing && (command || git) ? 128 * 1024 : undefined,
  );
  if (executing && (command || git) && !stdout.startsWith("{")) return { stdout };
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
