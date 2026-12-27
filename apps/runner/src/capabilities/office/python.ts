/** 将预定义的文档操作交给专用 Python。虚拟环境按入口路径启动，二进制和库按实际路径授权。 */
import { constants, readFileSync, readlinkSync } from "node:fs";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import { officeFormats } from "@minibot/protocol";
import type { OfficeDocuments } from "./ports.ts";
import { officePythonScript } from "./python-script.ts";
import { installedFile, installedPath, runOfficeProcess, type OfficeScratch } from "./sandbox.ts";

const errors = new Map<string, string>([
  ["python-unavailable", "当前 Python 环境缺少该格式需要的固定版本 Office 库"],
  ["sheet-missing", "工作簿里没有指定的工作表"],
  ["sheet-exists", "工作簿里已有同名工作表"],
  ["slide-missing", "演示文稿里没有指定的幻灯片"],
  ["find-missing", "文档里没有找到可替换的文本"],
  ["too-many-replacements", "文本替换的次数或长度超过上限"],
]);

function interpreterAliases(program: string, executable: string): string[] {
  const aliases: string[] = [];
  let path = program;
  while (path !== executable) {
    if (aliases.length >= 64) throw new Error("Python 启动路径的符号链接过多");
    const target = resolve(dirname(path), readlinkSync(path));
    aliases.push(path, target);
    path = join(installedPath(dirname(target), "office"), basename(target));
  }
  return aliases;
}

function pythonPaths(path: string | undefined) {
  const executable = installedFile(path, constants.X_OK, "office");
  if (!path || !executable) return;
  const bin = installedPath(dirname(path), "office");
  const program = join(bin, basename(path));
  const prefix = dirname(bin);
  const config = installedFile(join(prefix, "pyvenv.cfg"), constants.R_OK, "office");
  const prefixes = new Set([prefix, dirname(dirname(executable))]);
  const readFiles: string[] = [];
  const metadataFiles = interpreterAliases(program, executable);
  if (config) {
    const settings = readFileSync(config, "utf8");
    const base = /^executable\s*=[ \t]*(.+)$/m.exec(settings)?.[1]?.trim();
    const home = /^home\s*=[ \t]*(.+)$/m.exec(settings)?.[1]?.trim();
    const baseExecutable = installedFile(base);
    const homeDir = home && isAbsolute(home) ? installedPath(home) : undefined;
    // CPython 会按 pyvenv.cfg 的原路径找标准库，连同系统的路径别名一起检查。
    if (home && homeDir) metadataFiles.push(home, homeDir);
    if (baseExecutable) {
      prefixes.add(dirname(dirname(baseExecutable)));
      metadataFiles.push(baseExecutable);
    } else if (homeDir) prefixes.add(dirname(homeDir));
    readFiles.push(config);
  }
  const readDirs = [...prefixes].map((root) => installedPath(join(root, "lib"), "office"));
  readFiles.push(...[...prefixes].map((root) => installedPath(join(root, "Python"), "office")));
  return { program, readDirs, readFiles, metadataFiles };
}

/** 返回固定脚本适配器。解释器不可用时返回 undefined，脚本运行时才导入并验证库版本。 */
export function createPythonOffice(path: string | undefined): OfficeDocuments | undefined {
  let installation: ReturnType<typeof pythonPaths>;
  try {
    installation = pythonPaths(path);
  } catch {
    // 安装的入口或库路径可能无效，交给能力检测报告。
    return undefined;
  }
  if (!installation) return;
  const paths = installation;

  async function execute(
    scratch: OfficeScratch,
    request: object,
    signal?: AbortSignal,
  ): Promise<unknown> {
    const text = await runOfficeProcess({
      ...paths,
      scratch,
      args: ["-I", "-B", "-c", officePythonScript],
      input: JSON.stringify(request),
      maxBytes: 160 * 1024,
      timeoutMs: 20_000,
      signal,
    });
    const result: unknown = JSON.parse(text);
    if (result && typeof result === "object") {
      if ("data" in result) return result.data;
      if ("error" in result && typeof result.error === "string")
        throw new Error(errors.get(result.error) ?? "Python 无法处理该 Office 文件或修改");
    }
    throw new Error("Python 返回的 Office 结果无效");
  }

  return {
    async formats(scratch, signal) {
      const result = await execute(scratch, { op: "formats" }, signal);
      return Array.isArray(result) ? officeFormats.filter((format) => result.includes(format)) : [];
    },
    read: ({ scratch, input, format, selection, signal }) =>
      execute(scratch, { op: "read", format, input, ...selection }, signal),
    async write({ scratch, input, output, format, changes, signal }) {
      await execute(scratch, { op: "write", format, input, output, changes }, signal);
    },
  };
}
