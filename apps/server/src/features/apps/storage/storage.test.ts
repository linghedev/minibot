/** 本地与远端的存储操作应使用同一份 SQL 子集、迁移格式与参数上限。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { appMigrations, storageCommand } from "./storage.ts";

test("SQL 只接受单条业务语句，系统表、连接管理与文件能力不随大小写或引用方式变化", () => {
  for (const sql of [
    "",
    "SELECT 1; SELECT 2",
    "SELECT 1; -- 后面还有一条语句\n COMMIT",
    "PRAGMA foreign_keys=OFF",
    "ATTACH DATABASE ? AS other",
    "DETACH DATABASE other",
    "VACUUM INTO ?",
    "BEGIN",
    "ROLLBACK",
    "CREATE VIRTUAL TABLE temp USING text()",
    "CREATE TRIGGER changed AFTER UPDATE ON users BEGIN SELECT 1; END",
    "SELECT load_extension('test')",
    "SELECT [readfile] /* block */ ('test')",
    'SELECT "WRITEFILE" (1,2)',
    "SELECT `fsdir`(?)",
    "SELECT * FROM pragma_database_list",
    "SELECT * FROM sqlite_schema",
    "SELECT * FROM [__MINIBOT_OBJECTS]",
    "ALTER TABLE tasks RENAME TO '__minibot_migrations'",
    'DROP TABLE main."__minibot_migrations"',
    "INSERT INTO `__MiniBot_MiGrAtIoNs` VALUES (?,?)",
    "DELETE FROM /* 注释 */ __minibot_migrations",
    "SELECT ?100000",
    "SELECT '\0'",
    "SELECT '未闭合",
    "SELECT 1 /* 未闭合",
    "SELECT :x",
  ]) {
    assert.throws(() => storageCommand("DB.execute", [sql]), { kind: "invalid" }, sql);
  }
});

test("注释中的标点不切分 SQL，字符串和绑定参数不会被重新解释", () => {
  const sql = "SELECT 'a;''b' AS value, ? AS extra";
  const args = ["'; DELETE FROM __minibot_migrations; --"];
  assert.deepEqual(storageCommand("DB.execute", [{ sql: "/* ; */ " + sql + "; -- ;", args }]), {
    op: "DB.execute",
    sql,
    args,
  });
  const query = "SELECT 'a;''b' AS value, 'edit' AS format";
  const [migration] = appMigrations([
    { name: "01", sql: query + ";\nCREATE UNIQUE INDEX names ON tasks(name);" },
  ]);
  assert.deepEqual(migration?.statements, [query, "CREATE UNIQUE INDEX names ON tasks(name)"]);
});

test("占位符按最大参数序号校验，不能将遗漏的参数悄悄写成空值", () => {
  const sql = "SELECT ?1, ?1, ?, '?'";
  const args = [12, 34];
  assert.deepEqual(storageCommand("DB.execute", [{ sql, args }]), { op: "DB.execute", sql, args });
  assert.throws(() => storageCommand("DB.execute", [{ sql, args: [1] }]), { kind: "invalid" });
  assert.throws(() => storageCommand("DB.execute", [{ sql, args: [1, 2, 3] }]), {
    kind: "invalid",
  });
  assert.throws(() => appMigrations([{ name: "01", sql: "INSERT INTO tasks VALUES (?)" }]), {
    kind: "invalid",
  });
});

test("参数按操作校验，文件内容、键和 SQL 按 UTF-8 字节限制", () => {
  for (const [op, args] of [
    ["DB.exec", ["SELECT 1"]],
    ["DB.execute", "SELECT 1"],
    ["DB.execute", [null]],
    ["DB.execute", [{ sql: "SELECT ?", args: [{ a: 1 }] }]],
    ["DB.execute", [{ sql: "SELECT ?", args: Array.from({ length: 101 }, () => 0) }]],
    ["DB.execute", [{ sql: "SELECT ?", args: [1], appId: "other" }]],
    ["KV.put", ["missing"]],
    ["KV.put", ["invalid", Number.NaN]],
    ["KV.get", [""]],
    ["FILES.get", ["a", "b"]],
    ["FILES.delete", ["a\0b"]],
    ["FILES.put", ["键".repeat(171), "value"]],
  ] as const) {
    assert.throws(() => storageCommand(op, args), { kind: "invalid" });
  }
  assert.throws(() => storageCommand("DB.execute", ["SELECT '" + "字".repeat(22000) + "'"]), {
    kind: "too-large",
  });
  assert.throws(() => storageCommand("FILES.put", ["image", "字".repeat(350000)]), {
    kind: "too-large",
  });
  assert.throws(() => appMigrations([{ name: "01", sql: "SELECT 1;".repeat(129) }]), {
    kind: "too-many",
  });
  assert.deepEqual(storageCommand("KV.put", ["a", [true, 2, null]]), {
    op: "KV.put",
    key: "a",
    value: "[true,2,null]",
  });
});
