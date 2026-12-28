/**
 * 本地应用存储。每个应用拥有独立目录和一个 Turso 库，平台元数据和业务迁移在同一事务内提交。
 * 文件名和键都只作为绑定参数，禁止应用指定宿主路径。按应用串行化迁移、调用和删除，空闲后关闭连接。
 */
import { createHash } from "node:crypto";
import { lstat, mkdir, readdir, rm } from "node:fs/promises";
import { join } from "node:path";
import type { Database, Transaction } from "@tursodatabase/database";
import { AppError } from "#core/errors.ts";
import { appMigrations, type AppStorage, type Statement, storageCommand } from "./storage.ts";

type Command = ReturnType<typeof storageCommand>;
type Queue = {
  tail: Promise<void>;
  pending: number;
  db?: Database;
  timer?: NodeJS.Timeout;
};

const initialize = [
  "PRAGMA foreign_keys = ON",
  "PRAGMA max_page_count = 262144",
  "CREATE TABLE IF NOT EXISTS __minibot_migrations (name TEXT PRIMARY KEY, hash TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS __minibot_objects (scope TEXT NOT NULL, key TEXT NOT NULL, value TEXT NOT NULL, PRIMARY KEY (scope,key))",
];

async function openDatabase(directory: string) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  // 数据库主文件和日志文件均由数据库自行打开，整个专属目录都不能含链接。
  if (
    !(await lstat(directory)).isDirectory() ||
    (await readdir(directory, { withFileTypes: true })).some((entry) => !entry.isFile())
  ) {
    throw new AppError("invalid", "应用数据目录中不能包含链接或子目录");
  }
  const { connect } = await import("@tursodatabase/database").catch(() => {
    throw new AppError("conflict", "当前服务器无法加载 Turso 本地数据库");
  });
  const db = await connect(join(directory, "app.db"), { timeout: 1000, defaultQueryTimeout: 2000 });
  try {
    for (const sql of initialize) await db.exec(sql);
    return db;
  } catch (error) {
    await db.close();
    throw error;
  }
}

async function executeSql(tx: Transaction, command: Statement) {
  const { sql, args } = command;
  const stmt = await tx.prepare(sql);
  try {
    const columns = stmt.columns().map((column) => column.name);
    const rows: Record<string, unknown>[] = [];
    if (!stmt.reader) {
      const info = await stmt.run(args);
      const insert = /^(?:insert|replace)\b/i.test(sql);
      return {
        rows,
        columns,
        rowsAffected: /^(?:create|alter|drop)\b/i.test(sql) ? 0 : info.changes,
        ...(insert ? { lastInsertRowid: info.lastInsertRowid } : {}),
      };
    }
    // 逐行核对上限，带 RETURNING 的写入超限时由外层事务一起回滚。
    let bytes = Buffer.byteLength(JSON.stringify(columns));
    for await (const row of stmt.iterate(args)) {
      bytes += Buffer.byteLength(JSON.stringify(row)) + 1;
      if (rows.length >= 1000 || bytes > 1024 * 1024)
        throw new AppError("too-large", "查询结果最多为 1000 行、1 MB，请分页查询");
      rows.push(row);
    }
    const rowsAffected = /^(?:insert|replace|update|delete)\b/i.test(sql) ? rows.length : 0;
    return { rows, columns, rowsAffected };
  } finally {
    stmt.close();
  }
}

async function execute(db: Database, command: Command) {
  if (command.op === "DB.execute")
    return db.transactionAsync(async (tx) => executeSql(tx, command))();
  if (command.op === "DB.batch")
    return db.transactionAsync(async (tx) => {
      const results = [];
      let bytes = 2;
      for (const statement of command.statements) {
        const result = await executeSql(tx, statement);
        bytes += Buffer.byteLength(JSON.stringify(result)) + 1;
        if (bytes > 1024 * 1024) throw new AppError("too-large", "批量查询的总结果不能超过 1 MB");
        results.push(result);
      }
      return results;
    })();
  const [scope, action] = command.op.split(".");
  if ("value" in command) {
    await db.run(
      "INSERT OR REPLACE INTO __minibot_objects (scope,key,value) VALUES (?,?,?)",
      scope,
      command.key,
      command.value,
    );
  } else if (action === "get") {
    const row = await db.get(
      "SELECT value FROM __minibot_objects WHERE scope=? AND key=?",
      scope,
      command.key,
    );
    return row ? JSON.parse(row.value) : null;
  } else {
    await db.run("DELETE FROM __minibot_objects WHERE scope=? AND key=?", scope, command.key);
  }
  return { ok: true };
}

async function disconnect(queue: Queue) {
  const db = queue.db;
  delete queue.db;
  await db?.close();
}

/** root 必须是部署者指定的私有目录。首次使用时才加载原生依赖，关闭后拒绝所有新调用。 */
export function createLocalStorage(root: string): AppStorage {
  const queues = new Map<string, Queue>();
  let closing: Promise<void> | undefined;
  let total = 0;

  async function schedule<T>(appId: string, work: (directory: string, queue: Queue) => Promise<T>) {
    if (closing) throw new AppError("conflict", "应用存储已经关闭");
    if (!/^[a-zA-Z0-9_-]{1,128}$/.test(appId)) throw new AppError("invalid", "应用标识无效");
    const queue: Queue = queues.get(appId) ?? { pending: 0, tail: Promise.resolve() };
    if (queue.pending >= 32 || total >= 128)
      throw new AppError("too-many", "应用存储繁忙，请稍后重试");
    const directory = join(root, createHash("sha256").update(appId).digest("hex"));
    queues.set(appId, queue);
    clearTimeout(queue.timer);
    queue.pending++;
    total++;
    const result = queue.tail.then(() => work(directory, queue));
    function done() {
      --total;
      if (--queue.pending || closing) return;
      if (!queue.db) {
        queues.delete(appId);
        return;
      }
      queue.timer = setTimeout(
        () => {
          // 关闭期间收到的调用也必须排队，不能在旧连接释放前重新打开同一文件。
          queue.tail = disconnect(queue)
            .catch((error: unknown) => {
              console.warn("关闭空闲的应用数据库失败", error);
            })
            .finally(() => {
              if (!queue.pending) queues.delete(appId);
            });
        },
        queues.size > 16 ? 0 : 15000,
      );
      queue.timer.unref();
    }
    queue.tail = result.then(done, done);
    return result;
  }

  async function use<T>(appId: string, work: (db: Database) => Promise<T>) {
    return schedule(appId, async (directory, queue) => {
      try {
        queue.db ??= await openDatabase(directory);
        return await work(queue.db);
      } catch (error) {
        if (error instanceof AppError) throw error;
        // 驱动异常可能包含宿主路径或 SQL 参数，不能原样返回给应用。
        throw new AppError("invalid", "应用数据库操作失败，请检查 SQL、约束、参数和数据大小");
      }
    });
  }

  return {
    async invoke(appId, operation, args) {
      const command = storageCommand(operation, args);
      return use(appId, (db) => execute(db, command));
    },
    async migrate(appId, migrations) {
      const files = appMigrations(migrations);
      return use(appId, (db) =>
        db.transactionAsync(async (tx) => {
          for (const { name, hash, statements } of files) {
            const previous = await tx.get(
              "SELECT hash FROM __minibot_migrations WHERE name=?",
              name,
            );
            if (previous) {
              if (previous.hash !== hash)
                throw new AppError("conflict", "已执行的应用迁移不能改写，请新增迁移文件");
              continue;
            }
            for (const sql of statements) await tx.run(sql);
            await tx.run("INSERT INTO __minibot_migrations (name,hash) VALUES (?,?)", name, hash);
          }
        })(),
      );
    },
    async remove(appId) {
      await schedule(appId, async (directory, queue) => {
        await disconnect(queue);
        await rm(directory, { recursive: true, force: true });
      });
    },
    close() {
      closing ??= Promise.all(
        [...queues.values()].map(async (queue) => {
          clearTimeout(queue.timer);
          await queue.tail;
          await disconnect(queue);
        }),
      ).then(() => queues.clear());
      return closing;
    },
  };
}
