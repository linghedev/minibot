/** 网关独立测试，不连接线上服务。平台接口用内存模拟，迁移语句和事务在临时 SQLite 上执行。 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { DatabaseSync } from "node:sqlite";
import { test } from "node:test";
import { serve } from "./channel.mjs";
import { storage } from "./storage.mjs";
import gateway from "./worker.mjs";

const request = (path, values) =>
  new Request("https://gateway.invalid/" + path, { headers: values });

test("网关拒绝普通浏览器、错误地址、无挑战和未配对的请求", async () => {
  const env = { MINIBOT_TOKEN: randomBytes(32).toString("hex") };
  const headers = { upgrade: "websocket", "x-minibot-nonce": crypto.randomUUID() };
  assert.equal((await gateway.fetch(request("v1/apps", headers), {})).status, 404);
  assert.equal(
    (await gateway.fetch(request("v1/apps", { ...headers, origin: "https://evil.invalid" }), env))
      .status,
    404,
  );
  assert.equal((await gateway.fetch(request("v1/apps", {}), env)).status, 404);
  assert.equal(
    (await gateway.fetch(request("v1/apps", { upgrade: "websocket" }), env)).status,
    404,
  );
  assert.equal((await gateway.fetch(request("other", headers), env)).status, 404);
});

test("签名只对单次连接和原文有效，跨连接重放不能执行操作", async () => {
  const token = randomBytes(32).toString("base64");
  let calls = 0;
  async function offer() {
    const socket = new EventTarget();
    const frames = [];
    const done = Promise.withResolvers();
    socket.readyState = 1;
    socket.send = (frame) => frames.push(JSON.parse(frame));
    socket.close = () => done.resolve(frames.at(-1));
    const nonce = crypto.randomUUID();
    await serve(socket, token, nonce, () => ++calls);
    assert.equal(
      frames[0].proof,
      createHmac("sha256", token)
        .update("gateway\n" + nonce + "\n" + frames[0].nonce)
        .digest("base64"),
    );
    const payload = JSON.stringify({ type: "remove", appId: "a" });
    const signature = createHmac("sha256", token)
      .update(frames[0].nonce + "\n" + payload)
      .digest("base64");
    return {
      proof: signature + "\n" + payload,
      send(text) {
        socket.dispatchEvent(new MessageEvent("message", { data: text }));
        return done.promise;
      },
    };
  }
  const first = await offer();
  assert.deepEqual(await first.send(first.proof), { type: "done", value: 1 });
  assert.deepEqual(await (await offer()).send(first.proof), { type: "error", code: "auth" });
  const changed = await offer();
  assert.deepEqual(await changed.send(changed.proof + " "), { type: "error", code: "auth" });
  assert.equal(calls, 1);
});

function platform(t) {
  const tables = new Map();
  const objects = new Map();
  const env = {
    TURSO_TOKEN: randomBytes(16).toString("hex"),
    TURSO_ORG: "test",
    TURSO_GROUP: "default",
    STORE: {
      get(key) {
        return objects.has(key) ? new Response(objects.get(key)) : null;
      },
      put(key, value, opts) {
        if (opts?.onlyIf && objects.has(key)) return null;
        objects.set(key, value);
      },
      delete(keys) {
        for (const key of Array.isArray(keys) ? keys : [keys]) objects.delete(key);
      },
      list({ prefix }) {
        return {
          objects: [...objects.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((key) => ({ key })),
        };
      },
    },
  };
  t.after(() => {
    for (const { db } of tables.values()) db.close();
  });
  t.mock.method(globalThis, "fetch", (url, options) => {
    assert.equal(options.headers.authorization, "Bearer " + env.TURSO_TOKEN);
    const prefix = "https://api.turso.tech/v1/organizations/test/databases";
    assert(url.startsWith(prefix));
    if (url === prefix) {
      const { name, group } = JSON.parse(options.body);
      assert.equal(group, "default");
      assert.match(name, /^mb-[0-9a-f]{24}$/);
      if (tables.has(name)) return new Response(null, { status: 409 });
      const database = { Name: name, DbId: crypto.randomUUID(), Hostname: name + ".turso.io" };
      tables.set(name, { database, db: new DatabaseSync(":memory:") });
      return Response.json({ database });
    }
    const name = url.slice(prefix.length + 1).split("/")[0];
    const current = tables.get(name);
    if (!current) return new Response(null, { status: 404 });
    if (options.method === "DELETE") {
      current.db.close();
      tables.delete(name);
      return new Response(null, { status: 204 });
    }
    if (options.method === "POST") return Response.json({ jwt: "db-" + name });
    return Response.json({ database: current.database });
  });

  function createClient({ url, authToken }) {
    const name = new URL(url).hostname.split(".")[0];
    assert.equal(authToken, "db-" + name);
    const db = tables.get(name).db;
    return {
      transaction() {
        db.exec("begin");
        return {
          closed: false,
          execute(statement) {
            const { sql, args = [] } =
              typeof statement === "string" ? { sql: statement } : statement;
            const stmt = db.prepare(sql);
            const columns = stmt.columns().map((column) => column.name);
            if (columns.length) return { columns, rows: stmt.all(...args), rowsAffected: 0 };
            const { changes, lastInsertRowid } = stmt.run(...args);
            return { columns, rows: [], rowsAffected: changes, lastInsertRowid };
          },
          batch(statements) {
            return statements.map((statement) => this.execute(statement));
          },
          commit() {
            db.exec("commit");
            this.closed = true;
          },
          rollback() {
            db.exec("rollback");
            this.closed = true;
          },
        };
      },
      close() {},
    };
  }
  return {
    tables,
    objects,
    call: (appId, operation) => storage(env, { ...operation, appId }, createClient),
  };
}

test("数据库按应用分配，迁移可重试且事务失败后保持原有记录，删除前确认数据库 ID", async (t) => {
  const { tables, objects, call } = platform(t);
  const migrate = (appId, migrations) => call(appId, { type: "migrate", migrations });
  const query = async (appId, sql, args = []) =>
    call(appId, { type: "storage", command: { op: "DB.execute", sql, args } });
  const initial = { name: "init", hash: "a", statements: ["create table expenses (amount int)"] };
  await migrate("a", [initial]);
  await migrate("a", [initial]);
  await migrate("a-preview-1", [initial]);
  assert.equal(tables.size, 2);
  await query("a", "insert into expenses values (?)", [42]);
  await assert.rejects(migrate("a", [{ ...initial, hash: "changed" }]), /mismatch/);
  await assert.rejects(
    migrate("a", [
      { name: "b", hash: "b", statements: ["delete from expenses", "delete from missing"] },
    ]),
    /missing/,
  );
  assert.equal((await query("a", "select * from expenses")).rows[0].amount, 42);
  assert.equal((await query("a-preview-1", "select * from expenses")).rows.length, 0);
  const batch = (statements) =>
    call("a", { type: "storage", command: { op: "DB.batch", statements } });
  await assert.rejects(
    batch([
      { sql: "delete from expenses", args: [] },
      { sql: "insert into missing values(1)", args: [] },
    ]),
    /missing/,
  );
  const [read, update] = await batch([
    { sql: "select * from expenses", args: [] },
    { sql: "update expenses set amount=?", args: [12] },
  ]);
  assert.equal(read.rows[0].amount, 42);
  assert.equal(update.rowsAffected, 1);
  assert.equal((await query("a", "select * from expenses")).rows[0].amount, 12);
  objects.set("a/code/1/module", "code");
  objects.set("a/FILES/example", "file");
  await call("a", { type: "undeploy" });
  assert(!objects.has("a/code/1/module"));
  assert.equal(objects.get("a/FILES/example"), "file");
  assert.equal((await query("a", "select * from expenses")).rows[0].amount, 12);
  const record = JSON.parse(objects.get("a/database"));
  assert(!objects.get("a/database").includes("db-" + record.name));
  tables.get(record.name).database.DbId = "replaced";
  await assert.rejects(call("a", { type: "remove" }), /storage/);
  assert.equal(tables.size, 2);
  tables.get(record.name).database.DbId = record.id;
  await call("a", { type: "remove" });
  await call("a", { type: "remove" });
  assert.equal(tables.size, 1);
  assert(!objects.has("a/database"));
  assert(objects.has("a-preview-1/database"));
});
