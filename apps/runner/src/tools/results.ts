/**
 * 公开原文按 Bot 和会话隔开，不放在模型能浏览的工作区。先原子写入再交付编号，
 * 压缩和任务结束都不会删掉它。只接受程序生成的编号，读取不解释输入中的路径。
 */
import { createHash, randomUUID } from "node:crypto";
import { lstat, mkdir, readFile, readdir, rename, rm, rmdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { RESULT_TTL, RESULT_QUOTA, RESULT_COUNT } from "@minibot/protocol";
import { isSafeId } from "#machine/home.ts";
import { queued } from "./shared.ts";

const valid = /^(?:web|local)_[a-f0-9]{32}$/;
const nextSweep = new Map<string, number>();
const temporary = /^\.[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/;

/** 每个 Bot 每小时至多检查一次，连同不再打开的例行任务会话和中断的临时文件一起清理。 */
export async function removeExpiredResults(root: string) {
  const now = Date.now();
  if ((nextSweep.get(root) ?? 0) > now) return;
  nextSweep.set(root, now + 60 * 60 * 1000);
  const dirs = await readdir(root, { withFileTypes: true }).catch(
    (error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return [];
      throw error;
    },
  );
  for (const entry of dirs) {
    if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
    const dir = join(root, entry.name);
    await queued(dir, async () => {
      try {
        const entries = await readdir(dir, { withFileTypes: true });
        let empty = true;
        for (const item of entries) {
          if (item.isFile() && (valid.test(item.name) || temporary.test(item.name))) {
            const file = join(dir, item.name);
            if ((await lstat(file)).mtimeMs <= now - RESULT_TTL) {
              await rm(file, { force: true });
              continue;
            }
          }
          empty = false;
        }
        if (empty) await rmdir(dir);
      } catch (error) {
        // 另一个进程刚清理了文件或写入了新结果，下次再检查这个目录。
        if (!["ENOENT", "ENOTEMPTY"].includes((error as NodeJS.ErrnoException).code ?? ""))
          throw error;
      }
    });
  }
}

/** 任务重试时，相同调用、相同原文复用原编号。没有调用编号的独立调用生成新编号。 */
export function resultId(
  kind: "web" | "local",
  jobId: string | undefined,
  callId: string | undefined,
  text: string,
) {
  const key = jobId && callId ? JSON.stringify([jobId, callId]) : randomUUID();
  return kind + "_" + createHash("sha256").update(key).update(text).digest("hex").slice(0, 32);
}

/** 原文只在受信任的会话目录里存取。过期、无权访问或不存在都返回空，配额不足时从最早的开始回收。 */
export function resultStore(dir: string) {
  async function write(id: string, data: unknown) {
    if (!valid.test(id)) throw new Error("结果编号无效。");
    const body = JSON.stringify(data);
    let bytes = Buffer.byteLength(body);
    if (bytes > RESULT_QUOTA) throw new Error("结果超过 64 MB，请缩小读取范围。");
    await mkdir(dir, { recursive: true, mode: 0o700 });
    const temp = join(dir, "." + randomUUID());
    try {
      await writeFile(temp, body, { mode: 0o600, flag: "wx", flush: true });
      const entries = await readdir(dir);
      const rows = await Promise.all(
        entries
          .filter((name) => valid.test(name) && name !== id)
          .map(async (name) => {
            const file = join(dir, name);
            const info = await lstat(file);
            return { file, size: info.size, time: info.mtimeMs };
          }),
      );
      const cutoff = Date.now() - RESULT_TTL;
      let count = 1;
      for (const row of rows.toSorted((a, b) => b.time - a.time)) {
        bytes += row.size;
        if (row.time <= cutoff || ++count > RESULT_COUNT || bytes > RESULT_QUOTA)
          await rm(row.file, { force: true });
      }
      await rename(temp, join(dir, id));
    } finally {
      await rm(temp, { force: true });
    }
  }
  return {
    async save(id: string, data: unknown) {
      await queued(dir, () => write(id, data));
    },
    async load(id: string): Promise<unknown> {
      if (!valid.test(id)) return;
      const file = join(dir, id);
      try {
        const info = await lstat(file);
        if (!info.isFile() || info.size > RESULT_QUOTA || info.mtimeMs <= Date.now() - RESULT_TTL)
          return;
        return JSON.parse(await readFile(file, "utf8"));
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT" || error instanceof SyntaxError)
          return;
        throw new Error("读取会话结果失败。", { cause: error });
      }
    },
  };
}

/** 每次打开会话时绑定的结果目录，不接受在工具参数中指定目录。 */
export type ResultStore = ReturnType<typeof resultStore>;
