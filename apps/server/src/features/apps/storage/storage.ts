/**
 * 应用数据后端的公共约定。运行时只提交操作与位置参数，应用 ID 由已鉴权的调用方决定。
 * 本地和远端使用相同的参数范围、迁移摘要和 SQL 子集，以免切换运行环境改变应用的数据权限。
 */
import { createHash } from "node:crypto";
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { migrationStatements, validateSql } from "./sql.ts";

/**
 * 每个应用和每个预览有独立的存储。传入同名的迁移只能重放相同内容。
 * 卸载应用时先停止分发请求，再调用 remove。close 等在途操作结束并释放连接。
 */
export type AppStorage = {
  invoke(appId: string, operation: string, args: unknown): Promise<unknown>;
  migrate(appId: string, migrations: { name: string; sql: string }[]): Promise<void>;
  remove(appId: string): Promise<void>;
  close(): Promise<void>;
};

/** 已校验占位符数量的单条 SQL，位置参数由数据库驱动绑定。 */
export type Statement = { sql: string; args: (string | number | null)[] };

type StorageCommand =
  | ({ op: "DB.execute" } & Statement)
  | { op: "DB.batch"; statements: Statement[] }
  | { op: "KV.get" | "KV.delete" | "FILES.get" | "FILES.delete"; key: string }
  | { op: "KV.put" | "FILES.put"; key: string; value: string };

const sqlStatement = z.union([
  z.string().transform((sql) => ({ sql, args: [] })),
  z.strictObject({
    sql: z.string(),
    args: z
      .array(z.union([z.number(), z.string(), z.null()]))
      .max(100)
      .default([]),
  }),
]);
const keySchema = z
  .string()
  .min(1)
  .refine((key) => Buffer.byteLength(key) <= 512 && !key.includes("\0"));
const executeArgs = z.tuple([sqlStatement]);
const batchArgs = z.tuple([z.array(sqlStatement).min(1).max(20)]);
const getArgs = z.tuple([keySchema]);
const putArgs = z.tuple([keySchema, z.json()]);
const migrationList = z
  .array(z.strictObject({ name: z.string().trim().min(1).max(200), sql: z.string() }))
  .max(128);

/** 数据库参数按位置绑定，键值和文件内容先转成 JSON 文本再交给具体存储。 */
export function storageCommand(operation: string, args: unknown): StorageCommand {
  if (!Array.isArray(args)) throw new AppError("invalid", "应用存储参数必须是数组");
  switch (operation) {
    case "DB.execute": {
      const parsed = executeArgs.safeParse(args);
      if (!parsed.success)
        throw new AppError("invalid", "DB.execute 需要 SQL 字符串或带 sql 和可选 args 的对象");
      const [value] = parsed.data;
      if (Buffer.byteLength(JSON.stringify(value.args)) > 1024 * 1024)
        throw new AppError("too-large", "数据库参数不能超过 1 MB");
      return { op: operation, sql: validateSql(value.sql, value.args.length), args: value.args };
    }
    case "DB.batch": {
      const parsed = batchArgs.safeParse(args);
      if (!parsed.success)
        throw new AppError("invalid", "DB.batch 需要 1 到 20 条带可选参数的 SQL");
      const [values] = parsed.data;
      if (Buffer.byteLength(JSON.stringify(values)) > 1024 * 1024)
        throw new AppError("too-large", "一批 SQL 和参数不能超过 1 MB");
      const statements = values.map(({ sql, args: params }) => ({
        sql: validateSql(sql, params.length),
        args: params,
      }));
      return { op: operation, statements };
    }
    case "KV.get":
    case "KV.delete":
    case "FILES.get":
    case "FILES.delete": {
      const parsed = getArgs.safeParse(args);
      if (!parsed.success) throw new AppError("invalid", "存储键要用 1 到 512 字节的字符串");
      return { op: operation, key: parsed.data[0] };
    }
    case "KV.put":
    case "FILES.put": {
      const parsed = putArgs.safeParse(args);
      if (!parsed.success)
        throw new AppError("invalid", "存储键要用 1 到 512 字节的字符串，值要能用 JSON 表示");
      const [key, data] = parsed.data;
      const value = JSON.stringify(data);
      if (Buffer.byteLength(value) > 1024 * 1024)
        throw new AppError("too-large", "单条应用数据不能超过 1 MB");
      return { op: operation, key, value };
    }
    default:
      throw new AppError("invalid", "不支持的应用存储操作");
  }
}

/** 保留发布包提供的顺序，摘要包含注释和空白，已发布的迁移文件只能追加、不能改写。 */
export function appMigrations(migrations: { name: string; sql: string }[]) {
  const parsed = migrationList.safeParse(migrations);
  if (!parsed.success) throw new AppError("invalid", "应用迁移需要文件名和 SQL，最多 128 份");
  const names = new Set<string>();
  let count = 0;
  return parsed.data.map(({ name, sql }) => {
    if (names.has(name)) throw new AppError("invalid", "应用迁移文件名不能重复");
    names.add(name);
    const statements = migrationStatements(sql);
    count += statements.length;
    if (count > 512) throw new AppError("too-many", "一次发布最多执行 512 条迁移语句");
    return { name, statements, hash: createHash("sha256").update(sql).digest("hex") };
  });
}
