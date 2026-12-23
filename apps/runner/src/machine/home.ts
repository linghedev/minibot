/**
 * runner 在本机的数据目录：`MINIBOT_HOME`，默认 `~/.minibot`。机器 id 和 server 发的机器凭证存在 `machine.json`（权限 600），
 * 每个 Bot 的东西在 `bots/<botId>/`（会话、`bot.json` 里的名称、取用过的它自己的技能 `skills/<name>/`），
 * 取用过的团队共享的技能在 `skills/<name>/`。目录用 id 不用名称，
 * Bot 改名后旧日志还在原处。成员发来的附件在 `attachments/<messageId>/`，同一条消息 @ 了几个 Bot 时它们共用。
 */
import { randomUUID } from "node:crypto";
import { chmod, mkdir, readFile, readdir, rename, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { join } from "node:path";

/** 数据目录。测试和同机起多个 runner 时用环境变量 `MINIBOT_HOME` 隔开。 */
export const dataDir = process.env.MINIBOT_HOME ?? join(homedir(), ".minibot");

/** 所有 Bot 目录的上一级。 */
export const botsDir = join(dataDir, "bots");

/** 某个 Bot 的目录。调用方先用 `isSafeId` 检查过 id。 */
export const botDir = (botId: string) => join(botsDir, botId);

/** id 会拼进文件路径，只允许字母、数字、`-` 和 `_`，防止 `..` 之类的路径。 */
export const isSafeId = (id: string) => /^[\w-]{1,100}$/.test(id);

/** 存机器 id 和机器凭证的文件。删掉它，这台机器下次启动时就作为一台新机器用加入密钥加入。 */
export const machineFile = join(dataDir, "machine.json");

/**
 * 读取本机的机器 id 和机器凭证。文件不存在、内容坏了、或者里面没有凭证（加入时没来得及存下）时，
 * 这台机器要作为一台新机器加入：返回一个新生成的 id、没有凭证，不写文件，等 server 发来凭证时由 `saveMachine` 一起写。
 * 文件的权限不是 600 时顺带改成 600。
 */
export async function loadMachine(): Promise<{ id: string; credential?: string }> {
  try {
    const saved: unknown = JSON.parse(await readFile(machineFile, "utf8"));
    const { id, credential } = (saved ?? {}) as Record<string, unknown>;
    if (typeof id === "string" && isSafeId(id) && typeof credential === "string" && credential) {
      await chmod(machineFile, 0o600);
      return { id, credential };
    }
  } catch {
    // 文件不存在或不是 JSON：这台机器还没有加入过，按新机器处理。
  }
  return { id: randomUUID() };
}

/**
 * 存下 server 在加入时发来的机器凭证，连同机器 id，权限 600。先写临时文件再改名，写到一半断电也不会留下坏掉的文件。
 * @throws 数据目录不可写时抛出文件系统错误
 */
export async function saveMachine(id: string, credential: string): Promise<void> {
  await mkdir(dataDir, { recursive: true });
  const temp = `${machineFile}.${process.pid}.tmp`;
  await writeFile(temp, JSON.stringify({ id, credential }), { mode: 0o600 });
  // `mode` 只在新建文件时生效，上次残留的临时文件要再改一次。
  await chmod(temp, 0o600);
  await rename(temp, machineFile);
}

/**
 * 某个 Bot 自己的一条技能取用到机器上的目录（D4）：`bots/<botId>/skills/<name>/`。只是缓存，每次取用时按 server 上的重新写。
 * 调用方先确认 `name` 符合技能名的规则（小写字母、数字和 `-`）。
 */
export const skillDir = (botId: string, name: string) => join(botDir(botId), "skills", name);

/** 团队共享的一条技能取用到机器上的目录（D4）：`skills/<name>/`，这台机器上的 Bot 共用。其余同 `skillDir`。 */
export const teamSkillDir = (name: string) => join(dataDir, "skills", name);

/** 一条消息的附件下载到机器上的目录（D7）：`attachments/<messageId>/`。调用方先用 `isSafeId` 检查过 id。 */
export const attachmentDir = (messageId: string) => join(dataDir, "attachments", messageId);

/** 某个 Bot 的记忆文件 `bots/<botId>/memory.md`，由 Bot 自己用 `write`、`edit` 维护；和 server 上主本的同步在 `memory.ts`。 */
export const memoryPath = (botId: string) => join(botDir(botId), "memory.md");

/** 记下 Bot 的名称，供本机其他 Bot 从目录名对应到名称。 */
export async function saveBotName(botId: string, name: string) {
  await mkdir(botDir(botId), { recursive: true });
  await writeFile(join(botDir(botId), "bot.json"), JSON.stringify({ name }));
}

/** 本机执行过任务的所有 Bot：id 和名称。读不到 `bot.json` 的名称为空。 */
export async function listBots(): Promise<{ id: string; name: string }[]> {
  const ids = await readdir(botsDir).catch(() => []);
  return Promise.all(
    ids.map(async (id) => {
      const text = await readFile(join(botsDir, id, "bot.json"), "utf8").catch(() => "{}");
      return { id, name: String(JSON.parse(text).name ?? "") };
    }),
  );
}
