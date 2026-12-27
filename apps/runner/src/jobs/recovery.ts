/**
 * runner 异常退出后用的任务日志。按 server 地址和机器 id 隔离，每个任务目录包含发件箱和 Pi 的检查点。
 * 发件箱逐条追加，写完才可发送。进程被杀时，没写到换行的末尾从未发送，可以截去。
 * 日志里只写任务归属和待发内容，server 下发的任务令牌只留在进程里。
 */
import { createHash } from "node:crypto";
import {
  appendFileSync,
  closeSync,
  constants,
  fstatSync,
  ftruncateSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import {
  doneSchema,
  eventMessageSchema,
  JOB_RECOVERY_TTL_MS,
  toolVisibility,
} from "@minibot/protocol";
import type { Done, EventMessage, Job } from "@minibot/protocol";
import { isSafeId } from "#machine/home.ts";
import { recoverToolEvents } from "./durable-events.ts";

const logPath = (dir: string) => join(dir, "outbox.jsonl");
const missing = (error: unknown) => (error as NodeJS.ErrnoException).code === "ENOENT";

type Metadata = { botId: string; sessionId: string };

/** 恢复一项任务需要的本地资料；收到 server 重投的任务前禁止使用 Pi 检查点。 */
export type SavedJob = Metadata & {
  journal: Journal;
  messages: (EventMessage | Done)[];
  done?: Done;
  memorySynced?: string;
  lastWrittenAt: number;
};

function privateDirectory(dir: string) {
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = lstatSync(dir);
  if (!stat.isDirectory() || (stat.mode & 0o077) !== 0) throw new Error("任务恢复目录须为私有目录");
}

function journal(dir: string) {
  const file = logPath(dir);
  return {
    dir: join(dir, "pi"),
    append(msg: EventMessage | Done, memorySynced: string | undefined) {
      const record = msg.type === "done" ? { done: msg, memorySynced } : msg;
      // 同步追加避免进程被杀时留下一批还在用户态队列里的消息；不等待物理磁盘刷盘。
      const fd = openSync(
        file,
        constants.O_WRONLY | constants.O_APPEND | constants.O_NOFOLLOW | constants.O_NONBLOCK,
      );
      try {
        appendFileSync(fd, `${JSON.stringify(record)}\n`);
      } finally {
        closeSync(fd);
      }
    },
    abandon() {
      // Pi 可能还在结束本轮执行。先删掉发件箱，等它退出后再删整个目录。
      try {
        unlinkSync(file);
      } catch (error) {
        if (!missing(error)) throw error;
      }
    },
    discard: () => rmSync(dir, { recursive: true, force: true }),
  };
}

/** 一个任务的恢复目录与追加日志。任务结束后由调用方处理清理。 */
export type Journal = ReturnType<typeof journal>;

function load(dir: string, jobId: string, now: number): SavedJob | undefined {
  const fd = openSync(logPath(dir), constants.O_RDWR | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = fstatSync(fd);
    if (!stat.isFile() || stat.nlink !== 1 || (stat.mode & 0o077) !== 0)
      throw new Error("任务恢复日志须为私有文件");
    if (now - stat.mtimeMs >= JOB_RECOVERY_TTL_MS) return;
    const content = readFileSync(fd);
    const end = content.lastIndexOf(0x0a) + 1;
    const [header, ...rows] = content.toString("utf8", 0, Math.max(0, end - 1)).split("\n");
    const meta = JSON.parse(header ?? "") as Partial<Metadata> & { version?: number };
    if (
      meta?.version !== 1 ||
      typeof meta.botId !== "string" ||
      typeof meta.sessionId !== "string" ||
      !isSafeId(meta.botId) ||
      !isSafeId(meta.sessionId)
    )
      throw new Error("任务恢复日志的头部无效");
    const saved: SavedJob = {
      botId: meta.botId,
      sessionId: meta.sessionId,
      journal: journal(dir),
      messages: [],
      lastWrittenAt: stat.mtimeMs,
    };
    const project = recoverToolEvents(toolVisibility);
    let migrated = false;
    for (const [index, row] of rows.entries()) {
      const raw = JSON.parse(row) as { done?: unknown; memorySynced?: unknown } | null;
      const done = raw?.done !== undefined ? doneSchema.parse(raw.done) : undefined;
      const msg = done ?? eventMessageSchema.parse(raw);
      if (saved.done || msg.jobId !== jobId || msg.seq !== saved.messages.length + 1)
        throw new Error("任务恢复日志的消息顺序无效");
      if (done) {
        saved.done = done;
        if (typeof raw?.memorySynced === "string") saved.memorySynced = raw.memorySynced;
      }
      if (msg.type === "event") {
        const projected = project(msg.event);
        if (JSON.stringify(projected) !== JSON.stringify(msg.event)) {
          msg.event = projected;
          rows[index] = JSON.stringify({
            type: msg.type,
            jobId: msg.jobId,
            seq: msg.seq,
            event: msg.event,
          });
          migrated = true;
        }
      }
      saved.messages.push(msg);
    }
    if (migrated) {
      const temporary = mkdtempSync(join(dir, ".outbox-"));
      try {
        const next = logPath(temporary);
        writeFileSync(next, [header, ...rows, ""].join("\n"), { mode: 0o600 });
        renameSync(next, logPath(dir));
      } finally {
        rmSync(temporary, { recursive: true, force: true });
      }
    } else if (end < content.length) ftruncateSync(fd, end);
    return saved;
  } finally {
    closeSync(fd);
  }
}

/**
 * 打开当前机器在这个 server 上的恢复目录，清理过期或无法校验的任务。
 * @throws 不能建立私有恢复目录时抛出文件系统错误
 */
export function openRecovery(dataDir: string, serverUrl: string, machineId: string) {
  const base = resolve(dataDir, "job-recovery");
  const scope = createHash("sha256")
    .update(JSON.stringify([new URL(serverUrl).href, machineId]))
    .digest("hex");
  privateDirectory(base);
  const root = join(base, scope);
  privateDirectory(root);
  const pending = new Map<string, SavedJob>();
  const now = Date.now();
  for (const entry of readdirSync(root, { withFileTypes: true })) {
    if (!entry.isDirectory() || !isSafeId(entry.name)) continue;
    const dir = join(root, entry.name);
    try {
      if ((lstatSync(dir).mode & 0o077) !== 0) throw new Error("任务目录须为私有目录");
      const saved = load(dir, entry.name, now);
      if (saved) {
        pending.set(entry.name, saved);
        continue;
      }
    } catch (error) {
      if (!missing(error)) console.error(`runner: 无法读取或校验任务 ${entry.name} 的恢复日志`);
    }
    journal(dir).discard();
  }
  return {
    pending,
    /** 建立新任务的目录和发件箱，返回后才可以开始执行。 */
    create(job: Job): Journal {
      if (!isSafeId(job.jobId)) throw new Error("任务 id 含有不允许的字符");
      const dir = join(root, job.jobId);
      mkdirSync(dir, { mode: 0o700 });
      const next = journal(dir);
      try {
        mkdirSync(next.dir, { mode: 0o700 });
        appendFileSync(
          logPath(dir),
          `${JSON.stringify({ version: 1, botId: job.bot.id, sessionId: job.sessionId })}\n`,
          { flag: "wx", mode: 0o600 },
        );
        return next;
      } catch (error) {
        next.discard();
        throw error;
      }
    },
  };
}

/** 当前机器在一个 server 上使用的恢复日志。 */
export type Recovery = ReturnType<typeof openRecovery>;
