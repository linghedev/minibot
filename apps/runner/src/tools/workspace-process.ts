/**
 * 模型工具只可提交文件操作或已选定工作区的命令。这里固定程序、参数、可访问的目录和系统策略。
 * 程序路径和策略不接受工具参数，文件正文只经标准输入交给固定的文件进程。
 */
import { realpath } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { workspaceWorker } from "#machine/workspace-worker.ts";
import { runSandboxProcess, sandboxPaths } from "./bash.ts";
import { OUTPUT_LIMIT } from "./shared.ts";

/** 设备文件导入与命令隔离共用的保留目录名。 */
export const WORKSPACE_DEVICE_DIRECTORY = "device";

const commands = [
  "/bin/bash",
  "/bin/cat",
  "/bin/cp",
  "/bin/date",
  "/bin/ls",
  "/bin/mkdir",
  "/bin/mv",
  "/bin/pwd",
  "/bin/rm",
  "/bin/rmdir",
  "/bin/sleep",
  "/usr/bin/awk",
  "/usr/bin/basename",
  "/usr/bin/bzip2",
  "/usr/bin/cut",
  "/usr/bin/diff",
  "/usr/bin/du",
  "/usr/bin/find",
  "/usr/bin/grep",
  "/usr/bin/gzip",
  "/usr/bin/head",
  "/usr/bin/sed",
  "/usr/bin/sort",
  "/usr/bin/stat",
  "/usr/bin/tail",
  "/usr/bin/tar",
  "/usr/bin/tee",
  "/usr/bin/touch",
  "/usr/bin/tr",
  "/usr/bin/uniq",
  "/usr/bin/wc",
  "/usr/bin/zip",
];

type Request =
  | {
      kind: "command";
      work: string;
      resources: string;
      command: string;
      timeout: number;
    }
  | {
      kind: "file";
      allow: "literal" | "subpath";
      path: string;
      root: string;
      temp?: string;
      exclusive?: boolean;
      mutate?: boolean;
      input: string;
      outputBytes?: number;
    };

async function run(options: Request, signal?: AbortSignal): Promise<string> {
  if (options.kind === "command") {
    const { work, resources, command, timeout } = options;
    const deviceCopies = join(work, WORKSPACE_DEVICE_DIRECTORY);
    const privateLinks = await commandPrivateLinks(work, resources, deviceCopies, signal);
    const systemTools = `(literal ${commands.map((path) => JSON.stringify(path)).join(" ")})`;
    const workScope = sandboxPaths("subpath", [work]);
    const linkFilters = sandboxPaths("literal", privateLinks, 1);
    const profile = `
        (version 1)
        (deny default)
        (allow process-exec ${systemTools})
        (allow file-read* file-map-executable
          ${systemTools} (literal "/" "/dev/null")
          (subpath "/usr/lib" "/System/Library" "/private/var/db/dyld"))
        (allow file-read* ${sandboxPaths("subpath", [work, resources])})
        (allow file-write* (require-all ${workScope} (require-not ${sandboxPaths("literal", [work])})))
        (allow file-write-data (literal "/dev/null"))
        ;; 设备副本只由逐文件授权的工具读取。拒绝目录访问，避免 glob 和列表返回内部名称。
        (deny file-read* file-write* (subpath (param "PATH_subpath_2")))
        ${linkFilters ? `(deny file-read* file-write* ${linkFilters})` : ""}
        (deny file-link)
        (deny file-write-create (require-not (vnode-type REGULAR-FILE DIRECTORY)))
        (allow signal (target self))
      `;

    return runSandboxProcess({
      profile,
      literals: [work, ...privateLinks],
      subpaths: [work, resources, deviceCopies],
      program: "/bin/bash",
      args: ["--noprofile", "--norc", "-c", command],
      cwd: work,
      outputBytes: OUTPUT_LIMIT,
      timeoutMs: (Number.isFinite(timeout) && timeout > 0 ? Math.min(timeout, 60) : 30) * 1000,
      keepOutputTail: true,
      signal,
    });
  }
  const literals = [
    ...(options.allow === "literal" ? [options.path] : []),
    ...(options.temp ? [options.temp] : []),
  ];
  const subpaths = options.allow === "subpath" ? [options.root] : [];
  const filters = sandboxPaths(options.allow, options.allow === "literal" ? literals : subpaths);
  const temp =
    options.temp && options.allow === "subpath" ? `(literal (param "PATH_literal_0"))` : "";
  const writes =
    !options.temp && !options.mutate
      ? ""
      : `
    (allow file-write* ${filters} ${temp})
    (allow file-read* ${temp || filters})
    (deny file-write-create (require-not (vnode-type REGULAR-FILE DIRECTORY)))
    ${options.exclusive ? `(allow file-link ${filters} ${temp})` : ""}
  `;
  const profile = `
    (version 1)
    (deny default)
    (allow process-exec (literal "/usr/bin/perl"))
    (allow file-read* file-map-executable
      (literal "/" "/usr/bin/perl" "/dev/null")
      (subpath "/usr/lib" "/System/Library/Perl" "/private/var/db/dyld"))
    (allow sysctl-read (sysctl-name-prefix "hw."))
    (allow file-read* ${filters})
    ${writes}
  `;
  return runSandboxProcess({
    profile,
    literals,
    subpaths,
    program: "/usr/bin/perl",
    args: ["-e", workspaceWorker],
    cwd: "/",
    input: options.input,
    outputBytes: options.outputBytes ?? 65_536,
    timeoutMs: 20_000,
    signal,
  });
}

async function commandLinks(root: string, signal?: AbortSignal) {
  const links = JSON.parse(
    await run(
      {
        kind: "file",
        allow: "subpath",
        path: root,
        root,
        input: JSON.stringify({ path: root, action: "scan", remaining: 50_000 }),
        outputBytes: 2 * 1024 * 1024,
      },
      signal,
    ),
  ) as [string, string][];
  return links.map(
    ([path, link]) =>
      [
        Buffer.from(path, "base64").toString("utf8"),
        Buffer.from(link, "base64").toString("utf8"),
      ] as const,
  );
}

function isDeviceCopy(path: string, root: string): boolean {
  const rest = relative(root.normalize("NFC").toLowerCase(), path.normalize("NFC").toLowerCase());
  return rest !== ".." && !rest.startsWith(".." + sep) && !isAbsolute(rest);
}

async function pointsToCopies(path: string, link: string, copies: string): Promise<boolean> {
  let candidate = isAbsolute(link) ? sep : dirname(path);
  for (const part of link.split(sep)) {
    candidate = resolve(candidate, part);
    // 即使目标以 .. 离开副本目录，链接的原始文本也可能包含其中的名字。
    if (isDeviceCopy(candidate, copies)) return true;
  }
  try {
    return isDeviceCopy(await realpath(path), copies);
  } catch {
    // 目标可能不存在。尝试核对其最近上级，避免把经过目录链接的路径当成普通路径。
    for (let parent = dirname(candidate); ; parent = dirname(parent)) {
      try {
        return isDeviceCopy(await realpath(parent), copies);
      } catch {
        if (parent === dirname(parent)) return false;
      }
    }
  }
}

async function commandPrivateLinks(
  work: string,
  resources: string,
  deviceCopies: string,
  signal?: AbortSignal,
) {
  const workLinks = await commandLinks(work, signal);
  const resourceLinks = await commandLinks(resources, signal);
  const privateLinks: string[] = [];
  for (const [path, link] of [...workLinks, ...resourceLinks]) {
    signal?.throwIfAborted();
    if (await pointsToCopies(path, link, deviceCopies)) privateLinks.push(path);
  }
  return privateLinks;
}

/** 每次调用都启动独立的隔离进程。取消信号只影响当前调用。 */
export const workspaceProcess = { run };
