import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { once } from "node:events";
import { mkdir, mkdtemp, realpath, rm } from "node:fs/promises";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, test, type TestContext } from "node:test";
import { fileURLToPath } from "node:url";
import { PROTOCOL_VERSION, deviceServerSchema, type DevicePolicy } from "@minibot/protocol";
import { eq } from "drizzle-orm";
import { WebSocket } from "ws";
import type { Db } from "#core/db/client.ts";
import { users } from "#core/db/schema/account.ts";
import { devicePairs, devices } from "#core/db/schema/devices.ts";
import { createHub } from "#core/hub/hub.ts";
import { createEvents } from "#core/ws/events.ts";
import { mountSockets } from "#core/ws/sockets.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, hostKeyOnly } from "#testing/runner.ts";
import { createDeviceIdentity } from "./identity.service.ts";

const digest = (key: string) => createHash("sha256").update(key).digest("hex");
const origin = "http://127.0.0.1";
const legacyKey = randomBytes(32).toString("base64url");
const policy: DevicePolicy = {
  version: digest("policy"),
  root: "/private/device",
  capabilities: ["read", "disk"],
};
const hello = (deviceId: string = randomUUID(), policyOverride = policy) =>
  ({
    type: "device.hello",
    protocol: PROTOCOL_VERSION,
    deviceId,
    name: "设备",
    os: "darwin",
    policy: policyOverride,
  }) as const;
const changed = { type: "changed", resource: "devices" };

async function addMember(db: Db, name: string) {
  const [member] = await db
    .insert(users)
    .values({ name, email: randomUUID() + "@example.com", passwordHash: "测试" })
    .returning({ id: users.id, email: users.email, name: users.name });
  assert.ok(member);
  return member;
}

async function fixture(t: TestContext, db: Db) {
  const owner = await addMember(db, "小林");
  const peer = await addMember(db, "小周");
  const events = createEvents();
  const ownerPage = new FakeSocket();
  const peerPage = new FakeSocket();
  events.attach(ownerPage.asWebSocket(), { sessionId: "owner", member: owner });
  events.attach(peerPage.asWebSocket(), { sessionId: "peer", member: peer });
  const changes: [string, string][] = [];
  const received: [string, unknown][] = [];
  const identity = createDeviceIdentity({
    db,
    events,
    onConnect: (id) => changes.push(["connect", id]),
    onDisconnect: (id) => changes.push(["disconnect", id]),
    onPolicy: (id) => changes.push(["policy", id]),
    onMessage: (id, message) => received.push([id, message]),
  });
  const server = createServer();
  const attached: WebSocket[] = [];
  const sockets = mountSockets(server, {
    hub: createHub(hostKeyOnly(legacyKey)),
    events,
    authenticate: async () => undefined,
    deviceIdentity: {
      attach(ws) {
        attached.push(ws);
        identity.attach(ws);
      },
    },
  });
  t.after(() => {
    sockets.close();
    return new Promise<void>((resolve, reject) => {
      server.close((error) => (error ? reject(error) : resolve()));
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const url = `ws://127.0.0.1:${(server.address() as AddressInfo).port}`;

  async function connect() {
    const ws = new WebSocket(url + "/ws/device");
    const closed = new Promise<number>((resolve) => ws.once("close", resolve));
    await once(ws, "open");
    return {
      ws,
      closed,
      async next() {
        const [data] = await once(ws, "message", { signal: AbortSignal.timeout(3000) });
        return deviceServerSchema.parse(JSON.parse(String(data)));
      },
      send(message: unknown) {
        ws.send(JSON.stringify(message));
      },
    };
  }

  async function preview(code: string) {
    const connection = await connect();
    const response = connection.next();
    connection.send({ type: "device.pair", protocol: PROTOCOL_VERSION, code });
    assert.deepEqual(await response, {
      type: "device.owner",
      ownerName: owner.name,
      ownerId: owner.id,
    });
    return connection;
  }

  async function pair(input = hello()) {
    const { code } = await identity.pair(owner.id, origin);
    const connection = await preview(code);
    const response = connection.next();
    connection.send({ ...input, code });
    const welcome = await response;
    assert.equal(welcome.type, "device.welcome");
    assert.ok(welcome.credential);
    assert.equal(welcome.ownerId, owner.id);
    return { connection, deviceId: welcome.deviceId, credential: welcome.credential };
  }

  return {
    identity,
    owner,
    peer,
    ownerPage,
    peerPage,
    changes,
    received,
    attached,
    connect,
    preview,
    pair,
    serverOrigin: url.replace(/^ws:/, "http:"),
  };
}

async function until(check: () => boolean): Promise<void> {
  const end = Date.now() + 3000;
  while (!check()) {
    assert.ok(Date.now() < end, "等待设备回调超时");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
}

describe("设备身份", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();

  test("配对必须在确认所有者的连接上使用同一码，并且并发消费只成功一次", async (t) => {
    const { identity, owner, peer, ownerPage, peerPage, connect, preview } = await fixture(
      t,
      database.db,
    );
    const { code } = await identity.pair(owner.id, origin);
    assert.equal(Buffer.from(code, "base64url").length, 32);
    const [stored] = await database.db
      .select()
      .from(devicePairs)
      .where(eq(devicePairs.ownerId, owner.id));
    assert.equal(stored?.codeHash, digest(code));

    const skipped = await connect();
    const skippedReply = skipped.next();
    skipped.send({ ...hello(), code });
    assert.deepEqual(await skippedReply, { type: "device.reject", reason: "auth" });
    await skipped.closed;

    const first = await preview(code);
    const second = await preview(code);
    const wrongCode = await preview(code);
    const wrongReply = wrongCode.next();
    wrongCode.send({ ...hello(), code: randomBytes(32).toString("base64url") });
    assert.deepEqual(await wrongReply, { type: "device.reject", reason: "auth" });

    const replies = [first.next(), second.next()];
    first.send({ ...hello(), code });
    second.send({ ...hello(), code });
    const results = await Promise.all(replies);
    const accepted = results.find((result) => result.type === "device.welcome");
    assert.ok(accepted?.credential);
    assert.deepEqual(
      results.filter((result) => result.type !== "device.welcome"),
      [{ type: "device.reject", reason: "auth" }],
    );
    assert.equal(Buffer.from(accepted.credential, "base64url").length, 32);
    const rows = await database.db.select().from(devices).where(eq(devices.ownerId, owner.id));
    assert.equal(rows.length, 1);
    assert.equal(rows[0]?.credentialHash, digest(accepted.credential));
    assert.deepEqual(
      await database.db.select().from(devicePairs).where(eq(devicePairs.ownerId, owner.id)),
      [],
    );
    assert.deepEqual(ownerPage.sent, [changed]);
    assert.deepEqual(peerPage.sent, []);
    assert.deepEqual(await identity.list(peer.id), []);
    const listing = await identity.list(owner.id);
    assert.equal(listing[0]?.owner?.root, policy.root);
    assert.equal(JSON.stringify(listing).includes(accepted.credential), false);
    assert.equal(JSON.stringify(listing).includes(rows[0]!.credentialHash), false);

    const replay = await connect();
    const replayReply = replay.next();
    replay.send({ type: "device.pair", protocol: PROTOCOL_VERSION, code });
    assert.deepEqual(await replayReply, { type: "device.reject", reason: "auth" });
  });

  test("站点配置为本机 localhost 时，配对命令使用可直连的数字回环地址", async (t) => {
    const { identity, owner } = await fixture(t, database.db);
    assert.equal(
      (await identity.pair(owner.id, "http://localhost:3917")).serverUrl,
      "http://127.0.0.1:3917",
    );
    await assert.rejects(identity.pair(owner.id, "http://localhost.example.com:3917"), {
      kind: "invalid",
    });
  });

  test("并发签发受到限额限制，预览后过期的码不能登记，工作环境密钥无效", async (t) => {
    const { identity, owner, connect, preview } = await fixture(t, database.db);
    await assert.rejects(identity.pair(owner.id, "http://example.com"), { kind: "invalid" });
    const issued = await Promise.allSettled(
      Array.from({ length: 6 }, () => identity.pair(owner.id, origin)),
    );
    const available = issued.flatMap((result) =>
      result.status === "fulfilled" ? [result.value] : [],
    );
    assert.equal(available.length, 5);
    assert.equal(issued.find((result) => result.status === "rejected")?.reason.kind, "too-many");
    const { code } = available[0]!;
    const offered = await preview(code);
    await database.db
      .update(devicePairs)
      .set({ expiresAt: new Date(0) })
      .where(eq(devicePairs.codeHash, digest(code)));
    const expired = offered.next();
    offered.send({ ...hello(), code });
    assert.deepEqual(await expired, { type: "device.reject", reason: "auth" });
    await identity.pair(owner.id, origin);

    for (const [request, reason] of [
      [{ type: "device.pair", code: legacyKey, protocol: PROTOCOL_VERSION }, "auth"],
      [{ ...hello(), credential: legacyKey }, "auth"],
      [{ ...hello(), credential: legacyKey, protocol: PROTOCOL_VERSION - 1 }, "upgrade"],
      [{ type: "hello", hostKey: legacyKey, protocol: PROTOCOL_VERSION }, "invalid"],
      [{ type: "device.result", operationId: randomUUID(), outcome: { kind: "ok" } }, "invalid"],
    ] as const) {
      const ws = await connect();
      const rejected = ws.next();
      ws.send(request);
      assert.deepEqual(await rejected, { type: "device.reject", reason });
      await ws.closed;
    }
  });

  test("共享只展示公开字段，策略更新按版本和本机上限校验", async (t) => {
    const { identity, owner, peer, ownerPage, peerPage, changes, pair } = await fixture(
      t,
      database.db,
    );
    const { deviceId } = await pair();
    const update = { shared: true, paused: false, enabled: ["disk"] as ["disk"], version: 1 };
    await assert.rejects(identity.update(peer.id, deviceId, update), { kind: "not-found" });
    await assert.rejects(identity.remove(peer.id, deviceId), { kind: "not-found" });
    await assert.rejects(identity.update(owner.id, deviceId, { ...update, enabled: ["command"] }), {
      kind: "invalid",
    });
    assert.deepEqual(peerPage.sent, []);
    const [first, second] = await Promise.allSettled([
      identity.update(owner.id, deviceId, update),
      identity.update(owner.id, deviceId, update),
    ]);
    assert.equal(first.status, "fulfilled");
    assert.equal(first.value.owner?.version, 2);
    assert.equal(second.status, "rejected");
    assert.equal(second.reason.kind, "conflict");
    assert.deepEqual(await identity.list(peer.id), [
      {
        id: deviceId,
        name: "设备",
        os: "darwin",
        online: true,
        shared: true,
        paused: false,
        available: ["disk"],
      },
    ]);
    assert.deepEqual(ownerPage.sent, [changed, changed]);
    assert.deepEqual(peerPage.sent, [changed]);
    assert.deepEqual(changes, [
      ["connect", deviceId],
      ["policy", deviceId],
    ]);
    await identity.update(owner.id, deviceId, { ...update, version: 2, shared: false });
    assert.deepEqual(await identity.list(peer.id), []);
    assert.deepEqual(peerPage.sent, [changed, changed]);
  });

  test("新连接替换旧连接，旧回执被隔离，重连收紧的能力不会随旧本机配置恢复", async (t) => {
    const { identity, owner, changes, received, attached, connect, pair } = await fixture(
      t,
      database.db,
    );
    const { deviceId, credential, connection: first } = await pair();
    const reconnect = async (local: DevicePolicy) => {
      const connection = await connect();
      const welcome = connection.next();
      connection.send({ ...hello(deviceId, local), credential });
      assert.deepEqual(await welcome, {
        type: "device.welcome",
        deviceId,
        ownerId: owner.id,
        ownerName: owner.name,
      });
      return connection;
    };

    const forged = await connect();
    const rejected = forged.next();
    forged.send({ ...hello(deviceId, { ...policy, root: "/changed" }), credential });
    assert.deepEqual(await rejected, { type: "device.reject", reason: "invalid" });
    assert.ok(identity.online(deviceId));

    const request = {
      type: "device.prepare",
      operationId: randomUUID(),
      deviceId,
      policyVersion: policy.version,
      scope: digest("scope"),
      expiresAt: Date.now() + 10_000,
      operation: { action: "disk" },
    } as const;
    assert.equal(identity.send(deviceId, { ...request, expiresAt: 1 }), false);
    const sent = first.next();
    assert.equal(identity.send(deviceId, request), true);
    assert.deepEqual(await sent, request);

    const narrowed = { ...policy, version: digest("narrowed"), capabilities: ["read"] as ["read"] };
    const second = await reconnect(narrowed);
    await first.closed;
    assert.equal(identity.send(deviceId, request), false);
    assert.deepEqual(changes, [
      ["connect", deviceId],
      ["policy", deviceId],
      ["disconnect", deviceId],
      ["connect", deviceId],
    ]);
    const message = {
      type: "device.result",
      operationId: request.operationId,
      outcome: { kind: "ok" },
    };
    attached[0]!.emit("message", Buffer.from(JSON.stringify(message)), false);
    second.send(message);
    await until(() => received.length > 0);
    assert.deepEqual(received, [[deviceId, message]]);

    await reconnect(policy);
    assert.equal((await identity.list(owner.id))[0]?.owner?.version, 3);
    assert.deepEqual((await identity.list(owner.id))[0]?.owner?.enabled, ["read"]);
    assert.equal(identity.send(deviceId, request), false);
  });

  test("解绑、设备自撤销与删除账号关闭原连接并阻止旧凭证和待确认配对", async (t) => {
    const { identity, owner, peer, changes, connect, pair, preview } = await fixture(
      t,
      database.db,
    );
    const local = await pair();
    const removed = await pair();
    const account = await pair();
    const pending = await preview((await identity.pair(owner.id, origin)).code);
    const notified = local.connection.next();
    local.connection.send({ type: "device.revoke" });
    assert.deepEqual(await notified, { type: "device.reject", reason: "revoked" });
    await local.connection.closed;
    assert.equal(identity.online(local.deviceId), false);
    const remoteNotified = removed.connection.next();
    await identity.remove(owner.id, removed.deviceId);
    assert.deepEqual(await remoteNotified, { type: "device.reject", reason: "revoked" });
    assert.deepEqual(changes.slice(-4), [
      ["policy", local.deviceId],
      ["disconnect", local.deviceId],
      ["policy", removed.deviceId],
      ["disconnect", removed.deviceId],
    ]);

    const shared = { version: 1, shared: true, paused: false, enabled: ["disk"] as ["disk"] };
    await identity.update(owner.id, account.deviceId, shared);
    const stale = await connect();
    const staleReply = stale.next();
    stale.send({ ...hello(local.deviceId), credential: local.credential });
    assert.deepEqual(await staleReply, { type: "device.reject", reason: "revoked" });
    const accountNotice = account.connection.next();
    const pendingNotice = pending.next();
    await database.db.delete(users).where(eq(users.id, owner.id));
    identity.disconnectOwner(owner.id);
    assert.equal(identity.online(account.deviceId), false);
    assert.equal(
      identity.send(account.deviceId, { type: "device.cancel", operationId: randomUUID() }),
      false,
    );
    assert.deepEqual(await accountNotice, { type: "device.reject", reason: "revoked" });
    assert.deepEqual(await pendingNotice, { type: "device.reject", reason: "revoked" });
    assert.deepEqual(await identity.list(peer.id), []);
    assert.deepEqual(await identity.list(owner.id), []);
    await assert.rejects(identity.pair(owner.id, origin), { kind: "unauthenticated" });
    const later = await connect();
    const laterReply = later.next();
    later.send({ ...hello(account.deviceId), credential: account.credential });
    assert.deepEqual(await laterReply, { type: "device.reject", reason: "auth" });
  });

  test("超限的设备消息只断开该连接", async (t) => {
    const { identity, connect, pair, received } = await fixture(t, database.db);
    const unauthenticated = await connect();
    unauthenticated.ws.send("x".repeat(256 * 1024 + 1));
    assert.equal(await unauthenticated.closed, 1009);
    const device = await pair();
    const rejected = device.connection.next();
    for (let count = 0; count < 80; count++)
      device.connection.send({
        type: "device.result",
        operationId: randomUUID(),
        outcome: { kind: "ok" },
      });
    assert.deepEqual(await rejected, { type: "device.reject", reason: "busy" });
    await device.connection.closed;
    assert.ok(received.length < 80);
    assert.equal(identity.online(device.deviceId), false);
    assert.ok(identity.online((await pair()).deviceId));
  });

  test("未认证的连接超时，认证后的连接在心跳过期时断开", { timeout: 5000 }, async (t) => {
    const { identity, connect, pair, changes } = await fixture(t, database.db);
    let time = performance.now();
    t.mock.method(performance, "now", () => time);
    t.mock.timers.enable({ apis: ["setTimeout", "setInterval"] });
    const unauthenticated = await connect();
    const rejected = unauthenticated.next();
    time += 10_000;
    t.mock.timers.tick(10_000);
    assert.deepEqual(await rejected, { type: "device.reject", reason: "auth" });
    assert.equal(await unauthenticated.closed, 1008);

    const { connection, deviceId } = await pair();
    assert.equal(identity.online(deviceId), true);
    time += 60_000;
    assert.equal(identity.online(deviceId), false);
    assert.equal(
      identity.send(deviceId, { type: "device.cancel", operationId: randomUUID() }),
      false,
    );
    t.mock.timers.tick(60_000);
    assert.equal(await connection.closed, 1006);
    assert.deepEqual(changes, [
      ["connect", deviceId],
      ["disconnect", deviceId],
    ]);
  });

  test("真实设备 CLI 经数字回环 HTTP 配对并在重启后解除配对", { timeout: 20_000 }, async (t) => {
    const { identity, owner, serverOrigin } = await fixture(t, database.db);
    const directory = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-identity-"));
    const root = join(directory, "root");
    const home = join(directory, "identity");
    await mkdir(root, { mode: 0o700 });
    const entry = fileURLToPath(new URL("../../../../cli/src/cli.ts", import.meta.url));

    function launch(...extra: string[]) {
      const cli = spawn(
        process.execPath,
        [entry, "runner", "device", "--server", serverOrigin, "--root", root, ...extra],
        {
          env: { ...process.env, MINIBOT_DEVICE_HOME: home },
        },
      );
      const output = { stdout: "", stderr: "" };
      cli.stdout.setEncoding("utf8").on("data", (chunk) => {
        output.stdout += chunk;
      });
      cli.stderr.setEncoding("utf8").on("data", (chunk) => {
        output.stderr += chunk;
      });
      return { cli, output, exited: once(cli, "exit", { signal: AbortSignal.timeout(10_000) }) };
    }

    try {
      const { code } = await identity.pair(owner.id, serverOrigin);
      const device = launch();
      try {
        device.cli.stdin.end(code + "\nyes\n");
        await until(
          () => device.output.stdout.includes("设备已连接。") || device.cli.exitCode !== null,
        );
        assert.match(device.output.stdout, /设备已连接。/, device.output.stderr);
        assert.equal(device.output.stdout.includes(code), false);
        assert.equal((await identity.list(owner.id))[0]?.online, true);
      } finally {
        device.cli.kill("SIGTERM");
        await device.exited;
      }
      const revoked = launch("--revoke");
      revoked.cli.stdin.end();
      try {
        const [exitCode] = await revoked.exited;
        assert.equal(exitCode, 0, revoked.output.stderr);
        assert.match(revoked.output.stdout, /设备配对已解除。/);
        assert.deepEqual(await identity.list(owner.id), []);
      } finally {
        if (revoked.cli.exitCode === null) revoked.cli.kill("SIGTERM");
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  });
});
