/**
 * 工作环境的可信进程管理机器凭证、会话、摘要和记忆。各 Bot 的可写工作区和只读缓存位于自己的目录内，
 * 由 workspace.ts 检验访问权限。旧缓存不作为新任务的输入。设备身份保存在另一份数据目录。
 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** 数据目录。测试和同机起多个 runner 时用环境变量 `MINIBOT_HOME` 隔开。 */
export const dataDir = process.env.MINIBOT_HOME ?? join(homedir(), ".minibot");

/** 某个 Bot 的目录。调用方先用 `isSafeId` 检查过 id。 */
export const botDir = (botId: string) => join(dataDir, "bots", botId);

/** id 会拼进文件路径，只允许字母、数字、`-` 和 `_`，防止 `..` 之类的路径。 */
export const isSafeId = (id: string) => /^[\w-]{1,100}$/.test(id);

/** 每份工作环境独享这份凭证，不能随意删除或复制给另一个站点。 */
export const machineFile = join(dataDir, "machine.json");

/** 只在没有文件时生成新身份。旧凭证在原 Server 确认后补记站点，损坏或站点不符时要求恢复。 */
export async function loadMachine(
  site: string,
): Promise<{ id: string; credential?: string; unbound?: boolean }> {
  const file = await open(
    machineFile,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
  ).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") return undefined;
    throw error;
  });
  if (!file) return { id: randomUUID() };
  try {
    const metadata = await file.stat();
    if (
      !metadata.isFile() ||
      metadata.nlink !== 1 ||
      metadata.size > 8192 ||
      (process.getuid && metadata.uid !== process.getuid())
    )
      throw new Error("不安全的工作环境身份文件");
    if ((metadata.mode & 0o777) !== 0o600) await file.chmod(0o600);
    const value: unknown = JSON.parse(await file.readFile("utf8"));
    const { id, credential, server } = (value ?? {}) as Record<string, unknown>;
    if (typeof id !== "string" || !isSafeId(id) || typeof credential !== "string" || !credential)
      throw new Error("工作环境身份文件损坏");
    if (server !== undefined && server !== site) throw new Error("工作环境身份属于其他站点");
    return { id, credential, ...(server === undefined && { unbound: true }) };
  } finally {
    await file.close();
  }
}

/** 只在 Server 成功鉴权后原子写入凭证和站点。临时文件独占创建，不复用上次留下的路径。 */
export async function saveMachine(id: string, credential: string, server: string): Promise<void> {
  await mkdir(dataDir, { recursive: true, mode: 0o700 });
  const temp = machineFile + "." + randomUUID() + ".tmp";
  const file = await open(temp, "wx", 0o600);
  try {
    try {
      await file.writeFile(JSON.stringify({ id, credential, server }));
      await file.sync();
    } finally {
      await file.close();
    }
    await rename(temp, machineFile);
  } catch (error) {
    await unlink(temp).catch((err: NodeJS.ErrnoException) => {
      if (err.code !== "ENOENT") throw err;
    });
    throw error;
  }
}

/** 某个 Bot 的记忆文件 `bots/<botId>/memory.md`，由 Bot 自己用 `write`、`edit` 维护；和 server 上主本的同步在 `memory.ts`。 */
export const memoryPath = (botId: string) => join(botDir(botId), "memory.md");
