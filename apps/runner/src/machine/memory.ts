/**
 * Bot 记忆在机器上的那份（D1）：主本在 server，任务下发时 `job.botMemory` 带来全文，这里把它写成 `bots/<botId>/memory.md`，
 * Bot 在任务里用 `write`、`edit` 改这个文件，任务结束时有变化就在 `done.memory` 里报回全文。
 *
 * 不丢数据的做法：同一目录下的 `.memory-synced.md` 记着「server 上已经有的那一版」（下发时写入的、或报回后 server 确认收到的）。
 * 任务开始时比较三份：server 下发的、本地文件、`.memory-synced.md`：
 * - 本地文件没有、和下发的相同、或者和「已同步」的相同（本地没改过）：用下发的覆盖。
 * - 下发的和「已同步」的相同、本地不同：本地有还没报回的修改（上次任务被结束、runner 被结束、server 重启时没收到），
 *   保留本地的；这次任务结束时它和下发的不同，会被报回。
 * - 三份都不同（本地没报回的修改和 server 上别处的修改都有）：用下发的，后面接上本地那份，写明来历，让 Bot 自己整理；
 *   这样这次任务结束时合起来的全文被报回，两边的内容都不丢。
 * 同一个 Bot 在这台机器上还有别的任务在执行时什么都不改，用本地的（本地的更新，PRD K-3）。
 * 目录用 Bot 的 id，调用方先用 `isSafeId` 检查过。
 */
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { botDir, memoryPath } from "./home.ts";

const syncedPath = (botId: string) => join(botDir(botId), ".memory-synced.md");

const readOrUndefined = (file: string) =>
  readFile(file, "utf8").catch((err: NodeJS.ErrnoException) => {
    if (err.code === "ENOENT") return undefined;
    throw err;
  });

async function write(file: string, text: string) {
  await mkdir(join(file, ".."), { recursive: true });
  await writeFile(file, text);
}

/** 三份都改过时，接在下发的后面的说明。 */
export const UNSYNCED_HEADING =
  "<!-- 下面是这台机器上没来得及报回 server 的一版记忆。和上面的合并整理后，删掉这一段。 -->";

/**
 * 任务开始时准备记忆文件，规则见本文件开头。
 * @param server `job.botMemory`，server 上的主本
 * @param busy 同一个 Bot 在这台机器上还有别的任务在执行
 * @returns 准备好之后文件里的内容，放进系统提示词；`synced` 是这时记着的「已同步」那一版，报回被确认时用它判断有没有被别的任务改过
 * @throws 数据目录不可写时抛出文件系统错误
 */
export async function prepareMemory(
  botId: string,
  server: string,
  busy: boolean,
): Promise<{ text: string; synced: string | undefined }> {
  const local = await readOrUndefined(memoryPath(botId));
  const synced = await readOrUndefined(syncedPath(botId));
  if (busy && local !== undefined) return { text: local, synced };
  if (local === undefined || local === server || local === synced) {
    if (local !== server) await write(memoryPath(botId), server);
    if (synced !== server) await write(syncedPath(botId), server);
    return { text: server, synced: server };
  }
  if (synced === server) return { text: local, synced };
  const merged = server.trim() ? `${server.trimEnd()}\n\n${UNSYNCED_HEADING}\n\n${local}` : local;
  await write(memoryPath(botId), merged);
  await write(syncedPath(botId), server);
  return { text: merged, synced: server };
}

/** 任务结束时读记忆文件。文件不存在时返回空字符串。 */
export function readMemory(botId: string): Promise<string> {
  return readOrUndefined(memoryPath(botId)).then((text) => text ?? "");
}

/**
 * server 确认收到了某次任务报回的记忆（收到它的 `ack`）：把「已同步」记成这一版。
 * 这期间别的任务开始时已经把「已同步」换成了 server 更新的一版的话，不动它。
 * @param before 那次任务开始时 `prepareMemory` 给的 `synced`
 * @param reported 报回的全文
 */
export async function confirmMemory(
  botId: string,
  before: string | undefined,
  reported: string,
): Promise<void> {
  if ((await readOrUndefined(syncedPath(botId))) !== before) return;
  await write(syncedPath(botId), reported);
}
