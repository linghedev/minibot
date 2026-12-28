/**
 * 网关独占一个 R2 桶和一组 Turso 数据库。先持久化随机库名，同一应用的首次并发调用
 * 只会申请同一个库。完整的管理凭证不离开网关，短期数据库凭证只缓存在内存里。
 */
const encoder = new TextEncoder();
const credentials = new Map();

async function platform(env, path, method = "GET", data) {
  const root =
    "https://api.turso.tech/v1/organizations/" + encodeURIComponent(env.TURSO_ORG) + "/databases";
  const response = await fetch(root + path, {
    method,
    headers: { authorization: "Bearer " + env.TURSO_TOKEN, "content-type": "application/json" },
    body: data ? JSON.stringify(data) : undefined,
    redirect: "error",
    signal: AbortSignal.timeout(8000),
  });
  if ((method !== "POST" && response.status === 404) || (data && response.status === 409))
    return null;
  if (!response.ok) throw new Error("storage");
  return method === "DELETE" ? null : response.json();
}

async function registration(env, appId, create) {
  const key = appId + "/database";
  let stored = await env.STORE.get(key);
  if (!stored && !create) return null;
  if (!stored) {
    const name = "mb-" + crypto.randomUUID().replaceAll("-", "").slice(0, 24);
    const record = { org: env.TURSO_ORG, group: env.TURSO_GROUP, name };
    await env.STORE.put(key, JSON.stringify(record), {
      onlyIf: new Headers({ "if-none-match": "*" }),
    });
    stored = await env.STORE.get(key);
  }
  const current = await stored.json();
  if (
    !/^mb-[0-9a-f]{24}$/.test(current.name) ||
    current.org !== env.TURSO_ORG ||
    current.group !== env.TURSO_GROUP
  )
    throw new Error("storage");
  if (current.id && !/^[a-z0-9-]+\.turso\.io$/.test(current.host)) throw new Error("storage");
  if (!create || current.id) return current;

  const { name, group } = current;
  const result =
    (await platform(env, "", "POST", { name, group })) ?? (await platform(env, "/" + name));
  const database = result?.database;
  if (
    !database?.DbId ||
    database.Name !== name ||
    !/^[a-z0-9-]+\.turso\.io$/.test(database.Hostname)
  )
    throw new Error("storage");
  const registered = { ...current, id: database.DbId, host: database.Hostname };
  await env.STORE.put(key, JSON.stringify(registered));
  return registered;
}

async function connect(env, appId, createClient) {
  const { name, host, id } = await registration(env, appId, true);
  let credentialsForDb = credentials.get(id);
  if (!credentialsForDb || credentialsForDb.until <= Date.now()) {
    const { jwt } = await platform(
      env,
      "/" + name + "/auth/tokens?expiration=10m&authorization=full-access",
      "POST",
    );
    if (!jwt) throw new Error("storage");
    credentialsForDb = { jwt, until: Date.now() + 8 * 60 * 1000 };
    credentials.set(id, credentialsForDb);
    if (credentials.size > 128) credentials.delete(credentials.keys().next().value);
  }
  return createClient({ url: "https://" + host, authToken: credentialsForDb.jwt });
}

async function migrate(tx, files) {
  await tx.execute(
    "CREATE TABLE IF NOT EXISTS __minibot_migrations (name TEXT PRIMARY KEY, hash TEXT NOT NULL)",
  );
  const { rows } = await tx.execute("SELECT name,hash FROM __minibot_migrations");
  const previous = new Map(rows.map((row) => [row.name, row.hash]));
  const statements = [];
  for (const file of files) {
    if (previous.has(file.name)) {
      if (previous.get(file.name) !== file.hash) throw new Error("mismatch");
      continue;
    }
    statements.push(...file.statements, {
      sql: "INSERT INTO __minibot_migrations (name,hash) VALUES (?,?)",
      args: [file.name, file.hash],
    });
  }
  if (statements.length) await tx.batch(statements);
}

function resultFor(sql, { rows, columns, rowsAffected, lastInsertRowid }) {
  if (rows.length > 1000) throw new Error("large");
  const result = {
    rows,
    columns,
    rowsAffected: /^(?:create|alter|drop)\b/i.test(sql) ? 0 : rowsAffected,
    ...(/^(?:insert|replace)\b/i.test(sql) && lastInsertRowid != null
      ? { lastInsertRowid: Number(lastInsertRowid) }
      : {}),
  };
  if (encoder.encode(JSON.stringify(result)).length > 1024 * 1024) throw new Error("large");
  return result;
}

async function execute(tx, command) {
  if (command.op === "DB.execute") {
    const { sql, args } = command;
    return resultFor(sql, await tx.execute({ sql, args }));
  }
  const results = [];
  let bytes = 2;
  for (const statement of command.statements) {
    const result = resultFor(statement.sql, await tx.execute(statement));
    bytes += encoder.encode(JSON.stringify(result)).length + 1;
    if (bytes > 1024 * 1024) throw new Error("large");
    results.push(result);
  }
  return results;
}

async function objects(env, appId, { op, key, value }) {
  const [scope, verb] = op.split(".");
  if (!["FILES", "KV"].includes(scope)) throw new Error("invalid");
  // 对键取摘要，斜杠和 Unicode 不会改变所属应用，也不会突破 R2 的对象名长度限制。
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(key)));
  const digest = btoa(String.fromCharCode(...bytes))
    .replaceAll("/", "_")
    .replaceAll("+", "-");
  const object = appId + "/" + scope + "/" + digest;
  if (verb === "get") {
    const stored = await env.STORE.get(object);
    return stored ? stored.json() : null;
  }
  if (verb === "put") await env.STORE.put(object, value);
  else if (verb === "delete") await env.STORE.delete(object);
  else throw new Error("invalid");
  return { ok: true };
}

async function remove(env, appId) {
  const record = await registration(env, appId, false);
  if (record) {
    // 删除前核对名称和固定的数据库 ID，避免同名重建时误删其他数据库。
    const path = "/" + record.name;
    const existing = await platform(env, path);
    if (existing) {
      if (record.id && existing.database?.DbId !== record.id) throw new Error("storage");
      await platform(env, path, "DELETE");
    }
    credentials.delete(record.id);
  }
  await removePrefix(env, appId + "/");
}

async function removePrefix(env, prefix) {
  let cursor;
  do {
    const list = await env.STORE.list({ prefix, cursor });
    if (list.objects.length) await env.STORE.delete(list.objects.map((object) => object.key));
    cursor = list.truncated ? list.cursor : undefined;
  } while (cursor);
}

/** Server 在签名前用两种运行环境共享的 SQL 规则校验参数，动态应用没有签名权或存储接口。 */
export async function storage(env, input, createClient) {
  const { appId, command, migrations, type } = input;
  if (type === "undeploy") return removePrefix(env, appId + "/code/");
  if (type === "remove") return remove(env, appId);
  if (type !== "migrate" && type !== "storage") throw new Error("invalid");
  if (type === "storage" && command.op !== "DB.execute" && command.op !== "DB.batch")
    return objects(env, appId, command);
  if (type === "migrate" && !migrations.length) return;
  const db = await connect(env, appId, createClient);
  try {
    const tx = await db.transaction(
      type === "migrate" || command.op === "DB.batch" ? "write" : "deferred",
    );
    try {
      const result =
        type === "migrate" ? await migrate(tx, migrations) : await execute(tx, command);
      await tx.commit();
      return result;
    } finally {
      if (!tx.closed) await tx.rollback();
    }
  } finally {
    db.close();
  }
}
