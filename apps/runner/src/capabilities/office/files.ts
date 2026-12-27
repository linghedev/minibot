/** Office 输入归档和临时输出共用的文件检查。发布前只读取单链接的普通文件。 */
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import { FILE_MAX_BYTES, type OfficeFormat } from "@minibot/protocol";
import { officeArchiveLimits, officeInspector } from "./inspect.ts";
import { runOfficeProcess, type OfficeScratch } from "./sandbox.ts";

const failures = new Map([
  ["archive", "Office 文件不是有效的对应格式，或含不支持的归档结构"],
  ["dangerous", "Office 文件含宏、外部引用、动态字段、嵌入对象或不允许的公式"],
  ["size", "Office 文件超过归档展开量、图像或文档内容的上限"],
  ["unsupported", "Office 文件包含不支持的嵌入文件类型"],
]);

/** 在隔离进程中验证 OOXML。省略文件时只验证系统检查程序可以启动。 */
export async function inspectOfficeArchive(
  scratch: OfficeScratch,
  source?: { path: string; format: OfficeFormat },
  signal?: AbortSignal,
): Promise<void> {
  const limits = [FILE_MAX_BYTES, officeArchiveLimits.entries, officeArchiveLimits.expandedBytes];
  const code = await runOfficeProcess({
    scratch,
    program: "/usr/bin/perl",
    args: [
      "-e",
      officeInspector,
      ...(source ? [source.path, source.format, ...limits.map(String)] : []),
    ],
    maxBytes: 8192,
    timeoutMs: 10_000,
    signal,
  });
  if (code !== "ok") throw new Error(failures.get(code) ?? "Office 文件检查失败");
}

/** 屏蔽引擎生成的链接及特殊文件。调用方先核对父目录并等引擎进程组关闭。 */
export async function readOfficeOutput(path: string, limit = FILE_MAX_BYTES): Promise<Buffer> {
  const file = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const meta = await file.stat();
    if (!meta.isFile() || meta.nlink !== 1 || !meta.size || meta.size > limit)
      throw new Error("Office 成果不是合规的普通文件，或超过大小上限");
    const bytes = Buffer.alloc(meta.size + 1);
    let length = 0;
    while (length < bytes.length) {
      const { bytesRead } = await file.read(bytes, length, bytes.length - length, length);
      if (!bytesRead) break;
      length += bytesRead;
    }
    if (length !== meta.size) throw new Error("Office 成果大小在读取时发生变化");
    return bytes.subarray(0, length);
  } finally {
    await file.close();
  }
}
