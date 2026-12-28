/** 应用存储契约。每个场景使用独立临时目录、真实的 Turso 文件，无需平台数据库或云端凭证。 */
import assert from "node:assert/strict";
import { mkdtemp, mkdir, readdir, rm, symlink } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { createLocalStorage } from "./local.ts";

const initial = {
  name: "001.sql",
  sql: `-- 第一张业务表
    CREATE TABLE records(id INTEGER PRIMARY KEY, text TEXT NOT NULL);
    /* 注释中的 ; 和 ? 不参与切分 */
    INSERT INTO records(text) VALUES ('a;''b');`,
};

async function testStorage(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "minibot-app-storage-"));
  const storage = createLocalStorage(root);
  t.after(async () => {
    await storage.close();
    await rm(root, { force: true, recursive: true });
  });
  return { root, storage };
}

test("迁移可重放，数据库位置参数和对象键都不会被当作 SQL 执行", async (t) => {
  const { storage } = await testStorage(t);
  await Promise.all([storage.migrate("one", [initial]), storage.migrate("one", [initial])]);
  const text = "'; DROP TABLE records; --";
  const insert = await storage.invoke("one", "DB.execute", [
    { sql: "INSERT INTO records(text) VALUES (?)", args: [text] },
  ]);
  assert.deepEqual(insert, { rows: [], columns: [], rowsAffected: 1, lastInsertRowid: 2 });
  assert.deepEqual(
    await storage.invoke("one", "DB.execute", ["SELECT * FROM records ORDER BY id;"]),
    {
      columns: ["id", "text"],
      rows: [
        { id: 1, text: "a;'b" },
        { id: 2, text },
      ],
      rowsAffected: 0,
    },
  );
  await storage.invoke("one", "KV.put", [text, { ok: true }]);
  assert.deepEqual(await storage.invoke("one", "KV.get", [text]), { ok: true });
});

test("同一次发布中的迁移和记录一起回滚，成功后的文件内容不能改变", async (t) => {
  const { storage } = await testStorage(t);
  await storage.migrate("one", [initial]);
  const next = { name: "002.sql", sql: "INSERT INTO records(text) VALUES ('b')" };
  await assert.rejects(
    storage.migrate("one", [next, { name: "003.sql", sql: "INSERT INTO missing VALUES (1)" }]),
    { kind: "invalid" },
  );
  const count = () => storage.invoke("one", "DB.execute", ["SELECT count(*) AS n FROM records"]);
  assert.deepEqual(await count(), { rows: [{ n: 1 }], columns: ["n"], rowsAffected: 0 });
  await storage.migrate("one", [initial, next]);
  await assert.rejects(storage.migrate("one", [{ ...next, sql: "DELETE FROM records" }]), {
    kind: "conflict",
  });
  await assert.rejects(storage.migrate("one", [next, next]), { kind: "invalid" });
  await assert.rejects(
    storage.migrate("one", [{ name: "004.sql", sql: "DELETE FROM '__minibot_migrations'" }]),
    { kind: "invalid" },
  );
  await assert.rejects(
    storage.invoke("one", "DB.execute", ["UPDATE main.[__MINIBOT_MIGRATIONS] SET hash = ''"]),
    { kind: "invalid" },
  );
  await storage.migrate("one", [initial, next]);
  assert.deepEqual(await count(), { rows: [{ n: 2 }], columns: ["n"], rowsAffected: 0 });
});

test("多条语句作为一个事务，失败全部回滚，同时报名不会超额", async (t) => {
  const { storage } = await testStorage(t);
  await storage.migrate("event", [
    {
      name: "001.sql",
      sql: "CREATE TABLE seats(member TEXT PRIMARY KEY, waiting INTEGER NOT NULL)",
    },
  ]);
  const apply = (member: string) =>
    storage.invoke("event", "DB.batch", [
      [
        {
          sql: "INSERT INTO seats SELECT ?, count(*)>=2 FROM seats WHERE waiting=0",
          args: [member],
        },
        { sql: "SELECT waiting FROM seats WHERE member=?", args: [member] },
      ],
    ]);
  await Promise.all(["a", "b", "c", "d"].map(apply));
  const rows = async () =>
    (
      (await storage.invoke("event", "DB.execute", [
        "SELECT member,waiting FROM seats ORDER BY member",
      ])) as { rows: object[] }
    ).rows;
  const before = [
    { member: "a", waiting: 0 },
    { member: "b", waiting: 0 },
    { member: "c", waiting: 1 },
    { member: "d", waiting: 1 },
  ];
  assert.deepEqual(await rows(), before);
  await assert.rejects(
    storage.invoke("event", "DB.batch", [
      ["DELETE FROM seats WHERE member='b'", "INSERT INTO missing VALUES (1)"],
    ]),
  );
  assert.deepEqual(await rows(), before);
  for (const invalid of [
    [],
    Array(21).fill("select 1"),
    ["select 1", "PRAGMA foreign_keys=OFF"],
    ["select ?"],
  ]) {
    await assert.rejects(storage.invoke("event", "DB.batch", [invalid]), { kind: "invalid" });
  }
  const results = await storage.invoke("event", "DB.batch", [
    ["DELETE FROM seats WHERE member='a'", "UPDATE seats SET waiting=0 WHERE member='c'"],
  ]);
  assert.deepEqual(results, [
    { rows: [], columns: [], rowsAffected: 1 },
    { rows: [], columns: [], rowsAffected: 1 },
  ]);
  assert.deepEqual(await rows(), [
    { member: "b", waiting: 0 },
    { member: "c", waiting: 0 },
    { member: "d", waiting: 1 },
  ]);
});

test("键值、文件、应用和预览彼此独立，同名数据重启后还在，删除只影响指定应用", async (t) => {
  const { root, storage } = await testStorage(t);
  const key = "../../other/app.db";
  const value = "data:text/plain;base64,SGVsbG8=";
  await storage.invoke("app", "FILES.put", [key, value]);
  await storage.invoke("app", "KV.put", [key, true]);
  await storage.invoke("app-preview-1", "KV.put", [key, false]);
  await storage.migrate("app", [initial]);
  await storage.close();
  await assert.rejects(storage.invoke("app", "KV.get", [key]), { kind: "conflict" });

  const next = createLocalStorage(root);
  try {
    assert.equal(await next.invoke("app", "FILES.get", [key]), value);
    assert.equal(await next.invoke("app", "KV.get", [key]), true);
    assert.equal(await next.invoke("app-preview-1", "KV.get", [key]), false);
    assert.equal(await next.invoke("app-preview-1", "FILES.get", [key]), null);
    await assert.rejects(next.invoke("app-preview-1", "DB.execute", ["SELECT * FROM records"]), {
      kind: "invalid",
    });
    await next.invoke("app", "FILES.delete", [key]);
    assert.equal(await next.invoke("app", "FILES.get", [key]), null);
    assert.equal(await next.invoke("app", "KV.get", [key]), true);
    await next.remove("app");
    await next.remove("app");
    assert.equal(await next.invoke("app", "KV.get", [key]), null);
    assert.equal(await next.invoke("app-preview-1", "KV.get", [key]), false);
    await assert.rejects(next.invoke("app", "DB.execute", ["SELECT * FROM records"]), {
      kind: "invalid",
    });
  } finally {
    await next.close();
  }
});

test("同一应用的并发操作按调用顺序执行，关闭等待在途写入，超过队列上限时拒绝新请求", async (t) => {
  const { root, storage } = await testStorage(t);
  const batch = Array.from({ length: 32 }, (_, i) => storage.invoke("one", "KV.put", ["key", i]));
  const rejected = assert.rejects(storage.invoke("one", "KV.put", ["key", "未写入"]), {
    kind: "too-many",
  });
  await Promise.all([...batch, rejected, storage.close(), storage.close()]);
  const next = createLocalStorage(root);
  try {
    assert.equal(await next.invoke("one", "KV.get", ["key"]), 31);
    await Promise.all([next.invoke("one", "KV.put", ["key", 17]), next.remove("one")]);
    assert.equal(await next.invoke("one", "KV.get", ["key"]), null);
  } finally {
    await next.close();
  }
});

test("应用标识不能指定目录，已有数据库目录内的符号链接不会被打开", async (t) => {
  const { root, storage } = await testStorage(t);
  await assert.rejects(storage.remove(".."), { kind: "invalid" });
  await assert.rejects(storage.invoke("../app", "KV.get", ["key"]), { kind: "invalid" });
  await storage.migrate("one", []);
  await storage.close();
  const [directory] = await readdir(root);
  assert.ok(directory);
  const target = join(root, "private");
  await mkdir(target);
  await symlink(target, join(root, directory, "objects"), "dir");
  const next = createLocalStorage(root);
  try {
    await assert.rejects(next.invoke("one", "KV.get", ["key"]), { kind: "invalid" });
    await next.remove("one");
    assert.deepEqual(await readdir(target), []);
  } finally {
    await next.close();
  }
});

test("查询结果超出行数上限会中止，后续查询仍能正常执行", async (t) => {
  const { storage } = await testStorage(t);
  const data = Array.from({ length: 11 }, (_, n) => "(" + n + ")").join(",");
  await storage.migrate("one", [
    {
      name: "numbers.sql",
      sql: "CREATE TABLE numbers(n INTEGER); INSERT INTO numbers(n) VALUES " + data,
    },
  ]);
  await assert.rejects(
    storage.invoke("one", "DB.execute", ["SELECT a.n FROM numbers a, numbers b, numbers c"]),
    { kind: "too-large" },
  );
  assert.deepEqual(
    await storage.invoke("one", "DB.execute", ["SELECT count(*) AS n FROM numbers"]),
    { rows: [{ n: 11 }], columns: ["n"], rowsAffected: 0 },
  );
});

test("写入带有 RETURNING 时，返回超限也要回滚整次写入", async (t) => {
  const { storage } = await testStorage(t);
  await storage.migrate("one", [initial]);
  await storage.invoke("one", "DB.execute", ["INSERT INTO records(text) VALUES ('b'),('c')"]);
  await assert.rejects(
    storage.invoke("one", "DB.execute", [
      { sql: "UPDATE records SET text=? RETURNING text", args: ["x".repeat(380000)] },
    ]),
    { kind: "too-large" },
  );
  assert.deepEqual(
    await storage.invoke("one", "DB.execute", ["SELECT text FROM records ORDER BY id"]),
    { rows: [{ text: "a;'b" }, { text: "b" }, { text: "c" }], columns: ["text"], rowsAffected: 0 },
  );
});
