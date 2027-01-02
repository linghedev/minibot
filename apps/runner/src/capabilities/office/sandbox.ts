/**
 * 引擎要解析来源不明的文档，而且个人设备也用它，所以 Office 保留 macOS 的系统隔离，没有隔离时关闭。
 * Office 子进程只看到一次调用的临时文件和运行时。Seatbelt 策略失败时直接结束调用。
 */
import { accessSync, constants, lstatSync, realpathSync, statSync } from "node:fs";
import { mkdir, mkdtemp, rm } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { dataDir } from "#machine/home.ts";
import { officeIsolationAvailable, SANDBOX } from "#runtime/isolation.ts";
import { runProcess } from "#runtime/process.ts";

const SHELL = "/bin/bash";
const SYSTEM_LIBRARIES = ["/usr/lib", "/System/Library", "/private/var/db/dyld"];
const FILE_LIMIT = 'ulimit -c 0 && ulimit -f 65536 && ulimit -t 30 && exec "$@"';
const UNAVAILABLE = "当前环境没有可用的系统隔离，Office 功能不可用";
let active = 0;

/** 每次调用有一个只读输入目录和一个供引擎写入的临时目录，调用结束时一并删除。 */
export type OfficeScratch = { root: string; incoming: string; outgoing: string };

/** 进程内同时开放有限的临时目录，避免多个任务同时消耗文档处理资源。 */
export async function withOfficeScratch<T>(
  use: (scratch: OfficeScratch) => Promise<T>,
): Promise<T> {
  if (!officeIsolationAvailable()) throw new Error(UNAVAILABLE);
  if (active >= 2) throw new Error("Office 正在处理其他文件，请稍后重试");
  active++;
  let root: string | undefined;
  try {
    root = await mkdtemp(join("/private/tmp", "minibot-office-"));
    const incoming = join(root, "input");
    const outgoing = join(root, "output");
    await mkdir(incoming, { mode: 0o700 });
    await mkdir(outgoing, { mode: 0o700 });
    return await use({ root, incoming, outgoing });
  } finally {
    try {
      if (root) await rm(root, { recursive: true, force: true });
    } finally {
      active--;
    }
  }
}

function under(root: string, path: string): boolean {
  const rest = relative(root, path);
  return rest !== ".." && !rest.startsWith(".." + sep) && !isAbsolute(rest);
}

function physicalPath(path: string): string {
  try {
    return realpathSync(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    return join(physicalPath(dirname(path)), basename(path));
  }
}

type ManagedOffice = "office" | "office-render";
const installationId = /^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/;

function privateDirectory(path: string): boolean {
  const info = lstatSync(path);
  return info.isDirectory() && info.uid === process.getuid?.() && (info.mode & 0o077) === 0;
}

function managedPath(data: string, path: string, component: ManagedOffice | undefined): boolean {
  const [folder, install] = relative(data, path).split(sep);
  return (
    !!component &&
    folder === "components" &&
    !!install?.startsWith(`${component}-`) &&
    installationId.test(install.slice(component.length + 1)) &&
    privateDirectory(join(data, folder)) &&
    privateDirectory(join(data, folder, install))
  );
}

/** 允许独立安装和相应的托管组件子目录。工作环境数据目录及其上级不能作为运行时资源。 */
export function installedPath(path: string, component?: ManagedOffice): string {
  const actual = physicalPath(resolve(path));
  const data = physicalPath(resolve(dataDir));
  if (under(actual, data) || (under(data, actual) && !managedPath(data, actual, component)))
    throw new Error("Office 运行时必须位于独立的安装目录");
  return actual;
}

/** 核对部署者配置的绝对路径及其权限，返回 Seatbelt 使用的实际文件路径。 */
export function installedFile(
  path: string | undefined,
  mode = constants.X_OK,
  component?: ManagedOffice,
): string | undefined {
  if (!path || !isAbsolute(path)) return;
  try {
    const actual = installedPath(path, component);
    const info = statSync(actual);
    if (!info.isFile() || (info.mode & 0o022) !== 0) return;
    accessSync(actual, mode);
    return actual;
  } catch {
    // 安装可能缺失或服务用户没有访问权限。能力探测由调用方处理。
    return undefined;
  }
}

/** 运行程序和其直接加载的可信资源，文件数据仅在调用专用目录中可见。 */
export function runOfficeProcess(options: {
  scratch: OfficeScratch;
  program: string;
  args: readonly string[];
  readFiles?: readonly string[] | undefined;
  readDirs?: readonly string[] | undefined;
  metadataFiles?: readonly string[] | undefined;
  helpers?: readonly string[] | undefined;
  input?: string | undefined;
  signal?: AbortSignal | undefined;
  timeoutMs: number;
  maxBytes: number;
}): Promise<string> {
  if (!officeIsolationAvailable()) throw new Error(UNAVAILABLE);
  const {
    scratch,
    program,
    args,
    helpers = [],
    readFiles = [],
    readDirs = [],
    metadataFiles = [],
  } = options;
  const params: string[] = [];
  function paths(kind: "literal" | "subpath", values: readonly string[]): string {
    return [...new Set(values)]
      .map((value) => {
        const key = `PATH_${params.length / 2}`;
        params.push("-D", `${key}=${value}`);
        return `(${kind} (param "${key}"))`;
      })
      .join(" ");
  }
  const commands = paths("literal", [SHELL, program, realpathSync(program), ...helpers]);
  const resources = paths("subpath", [...SYSTEM_LIBRARIES, ...readDirs]);
  const locales = paths("subpath", ["/usr/share/locale"]);
  const files = paths("literal", ["/", "/dev/null", "/dev/random", "/dev/urandom", ...readFiles]);
  const ancestors = new Set<string>();
  for (const path of [
    program,
    realpathSync(program),
    ...helpers,
    ...readDirs,
    ...readFiles,
    scratch.root,
    ...metadataFiles,
  ]) {
    for (
      let parent = dirname(path);
      parent !== "/" && !ancestors.has(parent);
      parent = dirname(parent)
    )
      ancestors.add(parent);
  }
  const metadata = paths("literal", [...ancestors, ...metadataFiles]);
  const root = paths("literal", [scratch.root]);
  const outputRoot = paths("literal", [scratch.outgoing]);
  const incoming = paths("subpath", [scratch.incoming]);
  const outgoing = paths("subpath", [scratch.outgoing]);
  const profile = `
    (version 1)
    (deny default)
    (allow process-exec ${commands})
    (allow file-read* file-map-executable ${commands} ${resources})
    (allow file-read* ${files} ${root} ${incoming} ${outgoing} ${locales})
    (allow file-read-metadata ${metadata})
    (allow file-write* (require-all ${outgoing} (require-not ${outputRoot})))
    (allow file-write-data (literal "/dev/null"))
    (deny file-link)
    (deny file-write-create (require-not (vnode-type REGULAR-FILE DIRECTORY)))
    (allow signal (target self))
    (allow sysctl-read (sysctl-name-prefix "hw.")
      (sysctl-name "kern.ostype" "kern.osrelease" "kern.osversion" "kern.version" "kern.hostname"))
    ${helpers.length ? "(allow process-fork)" : ""}
  `;
  return runProcess({
    command: SANDBOX,
    args: [
      "-p",
      profile,
      ...params,
      SHELL,
      "--noprofile",
      "--norc",
      "-c",
      FILE_LIMIT,
      "minibot-office",
      program,
      ...args,
    ],
    cwd: scratch.outgoing,
    env: {
      HOME: scratch.outgoing,
      PATH: "/usr/bin:/bin",
      LANG: "en_US.UTF-8",
      LC_ALL: "en_US.UTF-8",
      TMPDIR: scratch.outgoing,
      TMP: scratch.outgoing,
      TEMP: scratch.outgoing,
    },
    timeoutMs: options.timeoutMs,
    maxBytes: options.maxBytes,
    input: options.input,
    signal: options.signal,
  });
}
