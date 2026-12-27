/**
 * 把一个常驻进程注册成 systemd 的系统服务：生成 unit 文件和环境变量文件，再调用 `systemctl` 启用并启动。
 * server 和 runner 都用它，各自在自己的 `service.ts` 里给出服务的设置（`ServiceSpec`）。
 *
 * - 装成系统服务（`/etc/systemd/system/`），不装成用户服务：用户服务在这个用户没有登录时不运行，除非另外开启 linger。
 *   所以安装要 root 权限。服务本身以 `User=` 指定的用户运行，工具权限由 Runner 另行限制。
 * - 环境变量不写进 unit 文件（所有用户都能读到），写进只有 root 能读的 `/etc/minibot/<服务名>.env`。
 * - 文件内容都由纯函数生成（`renderUnit`、`mergeEnvFile`、`checkHost`），只有 `installService` 读写系统。
 */
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  copyFileSync,
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { userInfo } from "node:os";
import { dirname, isAbsolute } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";

export { workspaceEngineEnv } from "./workspace.ts";

/** 一个服务的全部设置。 */
export type ServiceSpec = {
  /** unit 的名字，不带 `.service`。同名的服务重复安装时覆盖。 */
  name: string;
  description: string;
  /** 启动命令：程序和参数。程序必须是绝对路径，systemd 不按 `PATH` 找。 */
  exec: string[];
  /** 服务以哪个系统用户运行。 */
  user: string;
  /** 除了网络以外，还要等哪些 unit 启动之后再启动。对应的 unit 不存在时 systemd 忽略这一项。 */
  after?: string[];
  /**
   * 停止服务时是否留下子进程。`true` 对应 `KillMode=process`：只结束主进程；
   * `false` 是 systemd 的默认做法：结束这个服务启动的全部进程。
   */
  keepChildren: boolean;
  /** 进程以这些状态码退出时不再重启；其他情况一律重启。用于「重启也没用」的退出，如被 server 拒绝。 */
  noRestartExitCodes?: number[];
  /** 要写进环境变量文件的变量。值为空的不写，文件里已有的同名变量保持原样。 */
  env: Record<string, string | undefined>;
  /** 必须有值的变量：变量名对应缺少时给用户看的提示。这次没给、环境变量文件里也没有时，安装失败。 */
  required: Record<string, string>;
  /** 安装前把可执行文件拷到固定的位置。`exec[0]` 应当等于 `to`。 */
  binary?: { from: string; to: string };
  /** 重新执行这次安装所用的命令，没有 root 权限时用它拼出带 `sudo` 的提示。 */
  rerun: string[];
};

/** 服务的 unit 文件路径。 */
export const unitPath = (name: string) => `/etc/systemd/system/${name}.service`;

/** 服务的环境变量文件路径。 */
export const envPath = (name: string) => `/etc/minibot/${name}.env`;

/**
 * 服务默认以谁运行：经 `sudo` 执行安装时是执行 `sudo` 的那个用户，否则是当前用户。
 * 这样服务和这个用户手动运行时用的是同一个数据目录（`~/.minibot`），权限也相同。
 * @param flag 命令行 `--service-user` 的值，给了就用它
 */
export function serviceUser(flag?: string): string {
  return flag || process.env.SUDO_USER || userInfo().username;
}

// ExecStart 里的一个词。`%` 和 `$` 在 unit 文件里有特殊含义，要写两遍；含空白、引号、反斜杠或分号时加双引号。
function execWord(word: string): string {
  if (/[\n\r]/.test(word)) throw new Error("启动命令里不能有换行");
  const escaped = word.replaceAll("%", "%%").replaceAll("$", "$$$$");
  if (escaped !== "" && !/[\s"'\\;]/.test(escaped)) return escaped;
  return `"${escaped.replaceAll("\\", "\\\\").replaceAll('"', '\\"')}"`;
}

/**
 * 生成 unit 文件的内容。
 * @throws `exec[0]` 不是绝对路径，或启动命令里有换行
 */
export function renderUnit(spec: ServiceSpec): string {
  if (!isAbsolute(spec.exec[0] ?? "")) throw new Error("启动命令的程序必须是绝对路径");
  const after = ["network-online.target", ...(spec.after ?? [])].join(" ");
  const lines = [
    `# 由 --install-service 生成，重新安装时会被覆盖。环境变量在 ${envPath(spec.name)}。`,
    "[Unit]",
    `Description=${spec.description}`,
    `After=${after}`,
    "Wants=network-online.target",
    "",
    "[Service]",
    "Type=simple",
    `User=${spec.user}`,
    // 服务的工作目录是这个用户的主目录，不是 systemd 默认的根目录。
    "WorkingDirectory=~",
    `EnvironmentFile=${envPath(spec.name)}`,
    `ExecStart=${spec.exec.map(execWord).join(" ")}`,
    // 无论怎么退出都重启。间隔 5 秒时达不到 systemd 默认的启动次数上限（10 秒内 5 次），所以不会被放弃。
    "Restart=always",
    "RestartSec=5",
    ...(spec.noRestartExitCodes?.length
      ? [`RestartPreventExitStatus=${spec.noRestartExitCodes.join(" ")}`]
      : []),
    ...(spec.keepChildren ? ["KillMode=process"] : []),
    "",
    "[Install]",
    "WantedBy=multi-user.target",
    "",
  ];
  return lines.join("\n");
}

// 环境变量文件里的一个值。只含普通字符时原样写；否则用单引号（systemd 不处理里面的任何字符），
// 值本身含单引号时改用双引号并转义。
function envValue(value: string): string {
  if (/[\n\r]/.test(value)) throw new Error("环境变量的值不能有换行");
  if (/^[\w@%+=:,./-]*$/.test(value)) return value;
  if (!value.includes("'")) return `'${value}'`;
  return `"${value.replace(/[\\"$`]/g, "\\$&")}"`;
}

const envKey = (line: string) => /^\s*([A-Za-z_][A-Za-z0-9_]*)=/.exec(line)?.[1];

/** 环境变量文件里已经写了哪些变量。 */
export function envFileKeys(text: string): Set<string> {
  return new Set(text.split("\n").flatMap((line) => envKey(line) ?? []));
}

/**
 * 把这次的变量合并进环境变量文件。有值的变量替换文件里的同名行，没有同名行时加在末尾；
 * 其他行（用户自己加的变量、注释）原样保留。所以重新安装时不用把所有变量再给一遍。
 * @param existing 文件现在的内容，文件不存在时传空字符串
 * @throws 值里有换行
 */
export function mergeEnvFile(existing: string, vars: Record<string, string | undefined>): string {
  const pending = new Map(
    Object.entries(vars).flatMap(([key, value]) => (value ? [[key, value] as const] : [])),
  );
  const header =
    "# minibot 服务的环境变量，每行一个 `名字=值`。改完后用 systemctl restart 重启服务才生效。";
  const lines = existing === "" ? [header] : existing.replace(/\n$/, "").split("\n");
  const out: string[] = [];
  const written = new Set<string>();
  for (const line of lines) {
    const key = envKey(line);
    const value = key === undefined ? undefined : pending.get(key);
    if (key === undefined || value === undefined) {
      out.push(line);
      continue;
    }
    // 同一个变量在文件里出现多次时只留一行，否则后面的旧值会盖掉新值。
    if (written.has(key)) continue;
    out.push(`${key}=${envValue(value)}`);
    written.add(key);
  }
  for (const [key, value] of pending) if (!written.has(key)) out.push(`${key}=${envValue(value)}`);
  return `${out.join("\n")}\n`;
}

const shellWord = (word: string) =>
  /^[\w@%+=:,./-]+$/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`;

/**
 * 检查这台机器能不能安装服务。
 * @param host 当前系统的情况：`systemd` 表示 systemd 是否在运行，`uid` 在没有用户 id 的系统上是 `undefined`
 * @param sudo 没有 root 权限时提示用户执行的完整命令
 * @returns 不能安装时返回给用户看的原因，可以安装时返回 `undefined`
 */
export function checkHost(
  host: { platform: string; systemd: boolean; uid: number | undefined },
  sudo: string,
): string | undefined {
  if (host.platform !== "linux")
    return `--install-service 只支持 Linux（systemd），当前系统是 ${host.platform}。请去掉 --install-service 直接运行，或者用这个系统自己的服务管理工具。`;
  if (!host.systemd)
    return "这台机器没有运行 systemd（可能在容器里，或者用的是别的 init）。请去掉 --install-service 直接运行，用这台机器自己的方式让它常驻。";
  if (host.uid !== 0) return `注册系统服务需要 root 权限，请这样重新执行：\n  ${sudo}`;
  return undefined;
}

/**
 * 没有 root 权限时提示用户执行的命令。只保留安装所需的环境变量，避免让 shell 把密钥展开到命令行参数里。
 * @param env 当前进程的环境变量
 */
export function sudoCommand(spec: ServiceSpec, env: NodeJS.ProcessEnv): string {
  const carried = Object.keys(spec.env).filter((key) => spec.env[key] && env[key]);
  const preserve = carried.length ? " --preserve-env=" + carried.join(",") : "";
  return `sudo${preserve} ${spec.rerun.map(shellWord).join(" ")}`;
}

function userExists(user: string): boolean {
  try {
    execFileSync("id", ["-u", user], { stdio: "ignore" });
    return true;
  } catch {
    // id 以非零状态退出就是没有这个用户。
    return false;
  }
}

// 先写到旁边的临时文件再改名：目标可能正被运行中的服务使用，Linux 不允许直接改写正在执行的文件。
function replaceFile(to: string, write: (tmp: string) => void, mode: number) {
  const tmp = `${to}.tmp`;
  mkdirSync(dirname(to), { recursive: true });
  write(tmp);
  chmodSync(tmp, mode);
  renameSync(tmp, to);
}

function fail(message: string): number {
  console.error(message);
  return 1;
}

const samePath = (a: string, b: string) => existsSync(b) && realpathSync(a) === realpathSync(b);

/**
 * 注册并启动服务。已经装过同名服务时覆盖它的 unit 文件、合并环境变量文件，并重启服务。
 * 过程和结果打印到终端，不抛错。
 * @returns 进程的退出码：成功是 0，不能安装、安装失败或服务启动后没有保持运行是 1
 */
export async function installService(spec: ServiceSpec): Promise<number> {
  const problem = checkHost(
    {
      platform: process.platform,
      systemd: existsSync("/run/systemd/system"),
      uid: process.getuid?.(),
    },
    sudoCommand(spec, process.env),
  );
  if (problem) return fail(problem);
  if (!userExists(spec.user))
    return fail(`系统里没有用户 ${spec.user}，请用 --service-user 指定一个已有的用户。`);

  const unit = unitPath(spec.name);
  const envFile = envPath(spec.name);
  try {
    const env = mergeEnvFile(existsSync(envFile) ? readFileSync(envFile, "utf8") : "", spec.env);
    const keys = envFileKeys(env);
    const missing = Object.entries(spec.required).find(([key]) => !keys.has(key));
    if (missing) return fail(missing[1]);
    const unitText = renderUnit(spec);

    const { binary } = spec;
    if (binary && !samePath(binary.from, binary.to))
      replaceFile(binary.to, (tmp) => copyFileSync(binary.from, tmp), 0o755);
    replaceFile(envFile, (tmp) => writeFileSync(tmp, env, { mode: 0o600 }), 0o600);
    replaceFile(unit, (tmp) => writeFileSync(tmp, unitText), 0o644);
    for (const args of [["daemon-reload"], ["enable", spec.name], ["restart", spec.name]])
      execFileSync("systemctl", args, { stdio: "inherit" });
  } catch (error) {
    return fail(`安装服务失败：${(error as Error).message}`);
  }

  // 服务是 Type=simple，restart 在进程起来后就返回。等一会儿再看，才能发现一启动就退出的情况（如工作环境凭证不对）。
  await sleep(3000);
  try {
    execFileSync("systemctl", ["is-active", "--quiet", spec.name]);
  } catch {
    // is-active 以非零状态退出表示服务不在运行。
    return fail(
      `服务 ${spec.name} 已注册，但启动后没有保持运行。查看原因：journalctl -u ${spec.name} -n 50 --no-pager`,
    );
  }
  console.log(
    [
      `服务 ${spec.name} 已注册并启动，开机自动运行，以用户 ${spec.user} 的身份和权限运行。`,
      `  状态：systemctl status ${spec.name}`,
      `  日志：journalctl -u ${spec.name} -f`,
      `  环境变量：${envFile}（改完后 systemctl restart ${spec.name}）`,
      `  停用：systemctl disable --now ${spec.name}`,
    ].join("\n"),
  );
  return 0;
}
