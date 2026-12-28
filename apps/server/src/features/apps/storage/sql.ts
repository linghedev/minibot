/**
 * 本地与云端共用的应用 SQL 子集。调用方逐条 prepare，不把原始多句脚本交给数据库执行。
 * 连接、事务、扩展和平台表由宿主管理，标识符加引号或换大小写也不能越过这层约束。
 */
import { AppError } from "#core/errors.ts";

const firstWord =
  /^(?:select|values|with|insert|update|delete|replace)\b|^(?:create\s+(?:unique\s+)?(?:table|index)|alter\s+table|drop\s+(?:index|table))\b/i;
const reserved = /^(?:__minibot_|sqlite_|pragma_)/i;
const control =
  /^(?:pragma|attach|detach|vacuum|virtual|trigger|savepoint|rollback|commit|transaction)$/i;
// 这些函数可以读写外部资源，或在驱动返回第一行之前就分配任意大的缓冲区。
const blockedCall =
  /^(?:load_extension|readfile|writefile|fsdir|edit|eval|zipfile|fts3_tokenizer|randomblob|zeroblob|repeat|printf|format|lpad|rpad|generate_series)$/i;
const maxSqlBytes = 64 * 1024;

function invalid(): never {
  throw new AppError(
    "invalid",
    "应用 SQL 只能读写自己的业务表，不能访问系统表、文件、扩展或控制事务",
  );
}

function splitSql(sql: string, expected: number): string[] {
  if (Buffer.byteLength(sql) > maxSqlBytes)
    throw new AppError("too-large", "一份应用 SQL 不能超过 64 KB");
  if (sql.includes("\0")) invalid();
  // 游标必须连续匹配。落单的引号、未闭合注释和命名占位符都不能作为普通字符跳过。
  const token =
    /--[^\n]*|\/\*[\s\S]*?\*\/|'(?:''|[^'])*'|"(?:""|[^"])*"|\x60(?:\x60\x60|[^\x60])*\x60|\[[^\]]*\]|[a-zA-Z_][a-zA-Z_0-9$]*|\?\d*|[^'"[\x60?$:@]/gy;
  const statements: string[] = [];
  let statement = "";
  let parameters = 0;
  let checkCall = false;
  function finish() {
    const text = statement.trim();
    statement = "";
    if (!text) return;
    if (!firstWord.test(text)) invalid();
    if (parameters !== expected) throw new AppError("invalid", "应用 SQL 占位符与参数数量不符");
    parameters = 0;
    checkCall = false;
    statements.push(text);
    if (statements.length > 128) throw new AppError("too-many", "一份应用 SQL 最多包含 128 条语句");
  }
  while (token.lastIndex < sql.length) {
    const start = token.lastIndex;
    const part = token.exec(sql)?.[0];
    if (!part) invalid();
    if (part === ";") {
      finish();
      continue;
    }
    if (part.startsWith("--") || part.startsWith("/*")) {
      statement += " ";
      continue;
    }
    if (part === "/" && sql[start + 1] === "*") invalid();
    if (part[0] === "?") {
      // ? 占用下一个序号，?N 可以复用已有参数。驱动本身会将缺失参数按 NULL 执行。
      const index = part === "?" ? parameters + 1 : Number(part.slice(1));
      if (index < 1 || index > 100) invalid();
      parameters = Math.max(parameters, index);
    }
    // SQLite 在标识符位置也接受单引号，所有引用形式都检查。字符串参数可用 ? 传入。
    const quoted = /^["'[\x60]/.test(part);
    const word = quoted ? part.slice(1, -1).trim() : part;
    if (reserved.test(word) || (!quoted && control.test(word)) || (checkCall && part === "("))
      invalid();
    if (part.trim()) checkCall = blockedCall.test(word);
    statement += part;
  }
  finish();
  if (!statements.length) throw new AppError("invalid", "应用 SQL 不能为空");
  return statements;
}

/** 校验并拆分一份迁移，保留字符串里的分号，移除注释并拒绝未绑定的占位符。 */
export function migrationStatements(sql: string): string[] {
  return splitSql(sql, 0);
}

/** 单次调用只允许一条完整语句，参数另外绑定，避免在执行过程中改变连接状态。 */
export function validateSql(sql: string, argumentCount: number): string {
  const statements = splitSql(sql, argumentCount);
  if (statements.length !== 1) throw new AppError("invalid", "一次只能执行一条应用 SQL");
  return statements[0]!;
}
