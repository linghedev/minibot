/** 使用本机临时 HTTP 服务和真实设备子进程验证协议、文件上传及撤销。 */
import assert from "node:assert/strict";
// oxlint-disable-next-line no-restricted-imports -- 测试实际启动独立设备 CLI 进程。
import { spawn } from "node:child_process";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rm, stat, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import type { Socket } from "node:net";
import { once } from "node:events";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import {
  deviceClientSchema,
  PROTOCOL_VERSION,
  type DeviceClientMessage,
  type DeviceServerMessage,
} from "@minibot/protocol";

const owner = { ownerId: randomUUID(), ownerName: "小林" };
const code = randomBytes(32).toString("base64url");
const credential = randomBytes(32).toString("base64url");
const uploadToken = randomBytes(32).toString("base64url");
const scope = "a".repeat(64);

function frame(payload: Buffer, opcode = 1): Buffer {
  if (payload.length < 126)
    return Buffer.concat([Buffer.from([0x80 | opcode, payload.length]), payload]);
  const header = Buffer.alloc(4);
  header[0] = 0x80 | opcode;
  header[1] = 126;
  header.writeUInt16BE(payload.length, 2);
  return Buffer.concat([header, payload]);
}

function peer(socket: Socket, head: Buffer) {
  const waiting: DeviceClientMessage[] = [];
  let pending = head;
  let closed = false;
  function receive(chunk: Buffer): void {
    pending = Buffer.concat([pending, chunk]);
    while (pending.length >= 2) {
      const opcode = pending[0]! & 15;
      const masked = (pending[1]! & 0x80) !== 0;
      const shortLength = pending[1]! & 127;
      assert(masked);
      assert(shortLength < 127);
      const maskOffset = shortLength === 126 ? 4 : 2;
      if (pending.length < maskOffset + 4) return;
      const length = shortLength === 126 ? pending.readUInt16BE(2) : shortLength;
      const dataOffset = maskOffset + 4;
      if (pending.length < dataOffset + length) return;
      const payload = Buffer.alloc(length);
      for (let index = 0; index < length; index++) {
        payload[index] = pending[dataOffset + index]! ^ pending[maskOffset + (index % 4)]!;
      }
      pending = pending.subarray(dataOffset + length);
      if (opcode === 8) {
        socket.end(frame(payload, 8));
        return;
      }
      assert.equal(opcode, 1);
      waiting.push(deviceClientSchema.parse(JSON.parse(payload.toString()) as unknown));
    }
  }
  socket.on("data", receive);
  socket.on("close", () => {
    closed = true;
  });
  if (pending.length) receive(Buffer.alloc(0));
  return {
    send(message: DeviceServerMessage) {
      socket.write(frame(Buffer.from(JSON.stringify(message))));
    },
    async next() {
      return until(() => {
        if (closed && !waiting.length) throw new Error("设备连接提前关闭");
        return waiting.shift();
      });
    },
    close() {
      socket.destroy();
    },
  };
}

async function until<T>(find: () => T | undefined): Promise<T> {
  const deadline = Date.now() + 5000;
  do {
    const result = find();
    if (result !== undefined) return result;
    await delay(10);
  } while (Date.now() < deadline);
  throw new Error("等待设备测试事件超时");
}

test(
  "设备输入配对码并核对所有者，上传一次，重启查询，撤权时结束传输",
  {
    skip: process.platform !== "darwin" || process.getuid?.() === 0,
    timeout: 25_000,
  },
  async (t) => {
    const temp = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-test-"));
    const root = join(temp, "files");
    const home = join(temp, "identity");
    await mkdir(root, { mode: 0o700 });
    const original = Buffer.concat([Buffer.from("测试文件"), Buffer.from([0, 255])]);
    await writeFile(join(root, "sales.dat"), original);

    const peers: ReturnType<typeof peer>[] = [];
    const sockets = new Set<Socket>();
    let uploadMode: "normal" | "held" | "redirect" = "normal";
    let uploadClosed = false;
    const uploads: Buffer[] = [];
    const server = createServer(async (request, response) => {
      assert.equal(request.method, "PUT");
      assert.match(request.url ?? "", /^\/api\/device-transfer\/[a-f0-9-]+$/);
      assert.equal(request.headers.authorization, "Bearer " + uploadToken);
      assert.equal(request.headers["content-type"], "application/octet-stream");
      const chunks: Buffer[] = [];
      for await (const chunk of request) chunks.push(chunk as Buffer);
      uploads.push(Buffer.concat(chunks));
      if (uploadMode === "held")
        response.once("close", () => {
          uploadClosed = true;
        });
      else if (uploadMode === "redirect")
        response.writeHead(307, { Location: "/unsafe-redirect" }).end();
      else response.writeHead(204).end();
    });
    server.on("connection", (socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    server.on("upgrade", (request, socket: Socket, head) => {
      assert.equal(request.url, "/ws/device");
      const key = request.headers["sec-websocket-key"];
      assert.equal(typeof key, "string");
      const accept = createHash("sha1")
        .update(key + "258EAFA5-E914-47DA-95CA-C5AB0DC85B11")
        .digest("base64");
      socket.write(
        "HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: " +
          accept +
          "\r\n\r\n",
      );
      peers.push(peer(socket, head));
    });
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert(address && typeof address !== "string");
    const origin = "http://127.0.0.1:" + address.port;
    const children: ReturnType<typeof spawn>[] = [];
    t.after(async () => {
      for (const child of children) {
        if (child.exitCode !== null || child.signalCode !== null) continue;
        const exited = once(child, "close");
        child.kill();
        await Promise.race([
          exited,
          delay(300).then(() => {
            if (child.exitCode === null) child.kill("SIGKILL");
          }),
        ]);
      }
      for (const socket of sockets) socket.destroy();
      await new Promise<void>((resolve) => server.close(() => resolve()));
      await rm(temp, { recursive: true, force: true });
    });

    function launch(extra: string[] = []) {
      const entry = new URL("./main.ts", import.meta.url);
      const child = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          "import {runDevice} from " +
            JSON.stringify(entry.href) +
            "; await runDevice(process.argv.slice(1));",
          "--",
          "--server",
          origin,
          "--root",
          root,
          "--allow",
          "read,create",
          "--name",
          "我的设备",
          ...extra,
        ],
        { env: { ...process.env, MINIBOT_DEVICE_HOME: home }, stdio: ["pipe", "pipe", "pipe"] },
      );
      children.push(child);
      let output = "";
      child.stdout.on("data", (data) => {
        output += String(data);
      });
      child.stderr.on("data", (data) => {
        output += String(data);
      });
      return { child, output: () => output, exit: once(child, "exit") };
    }

    const first = launch();
    first.child.stdin.write(code + "\n");
    const socket = await until(() => peers[0]);
    assert.deepEqual(await socket.next(), {
      type: "device.pair",
      protocol: PROTOCOL_VERSION,
      code,
    });
    socket.send({ type: "device.owner", ...owner });
    await until(() => first.output().includes("请输入 yes") || undefined);
    assert(first.output().includes(owner.ownerId));
    assert(first.output().includes(origin));
    assert(!first.output().includes(code));
    await assert.rejects(stat(join(home, "identity.json")), { code: "ENOENT" });
    first.child.stdin.end("yes\n");
    const hello = await socket.next();
    assert(hello.type === "device.hello" && "code" in hello);
    assert.equal(hello.code, code);
    assert.deepEqual(hello.policy.capabilities, ["create", "read"]);
    const { deviceId } = hello;
    socket.send({ type: "device.welcome", deviceId, ...owner, credential });
    await until(() => first.output().includes("设备已连接") || undefined);

    const prepare = {
      type: "device.prepare" as const,
      operationId: randomUUID(),
      deviceId,
      policyVersion: hello.policy.version,
      scope,
      expiresAt: Date.now() + 60_000,
      operation: { action: "read" as const, path: "sales.dat" },
    };
    socket.send(prepare);
    const approved = await socket.next();
    assert(approved.type === "device.prepared" && approved.ok);
    assert.equal(approved.target, join(root, "sales.dat"));
    assert.deepEqual(uploads, []);
    const execute = {
      ...prepare,
      type: "device.execute" as const,
      fingerprint: approved.fingerprint,
      deadline: Date.now() + 20_000,
      uploadToken,
    };
    socket.send(execute);
    assert.deepEqual(await socket.next(), {
      type: "device.result",
      operationId: prepare.operationId,
      outcome: { kind: "file", size: original.length },
    });
    assert.deepEqual(uploads, [original]);

    socket.close();
    const reconnect = await until(() => peers[1]);
    const reconnectHello = await reconnect.next();
    assert(reconnectHello.type === "device.hello" && "credential" in reconnectHello);
    assert.equal(reconnectHello.credential, credential);
    reconnect.send({ type: "device.welcome", deviceId, ...owner });
    reconnect.send({
      type: "device.query",
      operationId: prepare.operationId,
      scope: "b".repeat(64),
    });
    assert.deepEqual(await reconnect.next(), {
      type: "device.result",
      operationId: prepare.operationId,
      outcome: { kind: "unknown" },
    });

    first.child.kill();
    assert.equal((await first.exit)[0], 0);
    const second = launch();
    const restarted = await until(() => peers[2]);
    const helloAgain = await restarted.next();
    assert(helloAgain.type === "device.hello" && "credential" in helloAgain);
    assert.equal(helloAgain.credential, credential);
    assert.equal(helloAgain.deviceId, deviceId);
    restarted.send({ type: "device.welcome", deviceId, ...owner });
    restarted.send({ type: "device.query", operationId: prepare.operationId, scope });
    assert.deepEqual(await restarted.next(), {
      type: "device.result",
      operationId: prepare.operationId,
      outcome: { kind: "file", size: original.length },
    });
    restarted.send(execute);
    assert.deepEqual(await restarted.next(), {
      type: "device.result",
      operationId: prepare.operationId,
      outcome: { kind: "file", size: original.length },
    });
    assert.deepEqual(uploads, [original]);

    const redirect = { ...prepare, operationId: randomUUID() };
    restarted.send(redirect);
    const redirectApproved = await restarted.next();
    assert(redirectApproved.type === "device.prepared" && redirectApproved.ok);
    uploadMode = "redirect";
    restarted.send({
      ...execute,
      operationId: redirect.operationId,
      fingerprint: redirectApproved.fingerprint,
    });
    assert.deepEqual(await restarted.next(), {
      type: "device.result",
      operationId: redirect.operationId,
      outcome: { kind: "error", code: "failed" },
    });
    assert.deepEqual(uploads, [original, original]);

    const next = { ...prepare, operationId: randomUUID() };
    restarted.send(next);
    const nextApproved = await restarted.next();
    assert(nextApproved.type === "device.prepared" && nextApproved.ok);
    uploadMode = "held";
    restarted.send({
      ...execute,
      operationId: next.operationId,
      fingerprint: nextApproved.fingerprint,
    });
    await until(() => uploads.length === 3 || undefined);
    assert.equal((await stat(join(home, "identity.json"))).mode & 0o777, 0o600);
    assert(!second.output().includes(credential));
    assert(!second.output().includes("sales.dat"));

    const revoking = launch(["--revoke"]);
    const newSocket = await until(() => peers[3]);
    const revokeHello = await newSocket.next();
    assert(revokeHello.type === "device.hello" && "credential" in revokeHello);
    assert.deepEqual(revokeHello.policy.capabilities, []);
    newSocket.send({ type: "device.welcome", deviceId, ...owner });
    assert.deepEqual(await newSocket.next(), { type: "device.revoke" });
    await until(() => uploadClosed || undefined);
    assert.deepEqual(await restarted.next(), { type: "device.revoke" });
    restarted.send({ type: "device.reject", reason: "revoked" });
    newSocket.send({ type: "device.reject", reason: "revoked" });
    assert.equal((await second.exit)[0], 0);
    assert.equal((await revoking.exit)[0], 0);
    await assert.rejects(readFile(join(home, "identity.json")), { code: "ENOENT" });
  },
);

test(
  "桌面进程核对所有者后才配对，重连拒绝换目录及换账号",
  { skip: process.platform !== "darwin" || process.getuid?.() === 0 },
  async (t) => {
    const { runDesktopDevice } = await import("./main.ts");
    const temp = await mkdtemp(join(await realpath(tmpdir()), "minibot-desktop-device-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const home = join(temp, "slots", randomUUID());
    const root = join(temp, "files");
    const otherRoot = join(temp, "new");
    await mkdir(root, { mode: 0o700 });
    await mkdir(otherRoot, { mode: 0o700 });
    const deviceId = randomUUID();
    const controller = new AbortController();
    const seen: DeviceClientMessage[] = [];
    let actualOwner = { ...owner, ownerId: randomUUID() };
    let closeTransport: (() => void) | undefined;
    class SyntheticSocket extends EventTarget {
      static OPEN = 1;
      readyState = 1;
      constructor() {
        super();
        closeTransport = () => this.dispatchEvent(new Event("close"));
        setImmediate(() => this.dispatchEvent(new Event("open")));
      }
      send(raw: string) {
        const message = deviceClientSchema.parse(JSON.parse(raw));
        seen.push(message);
        if (message.type === "device.pair") this.reply({ type: "device.owner", ...actualOwner });
        if (message.type === "device.hello")
          this.reply({
            type: "device.welcome",
            ...owner,
            deviceId,
            ...("code" in message && { credential }),
          });
        if (message.type === "device.revoke")
          this.reply({ type: "device.reject", reason: "revoked" });
      }
      reply(message: DeviceServerMessage) {
        setImmediate(() =>
          this.dispatchEvent(
            new MessageEvent("message", {
              data: JSON.stringify(message),
            }),
          ),
        );
      }
      close() {
        this.readyState = 3;
      }
    }

    const original = Object.getOwnPropertyDescriptor(globalThis, "WebSocket")!;
    Object.defineProperty(globalThis, "WebSocket", { ...original, value: SyntheticSocket });
    t.after(() => Object.defineProperty(globalThis, "WebSocket", original));
    let version = "";
    let confirmed = 0;
    const options = {
      origin: "https://team.example",
      ownerId: owner.ownerId,
      name: "桌面测试设备",
      root,
      home,
      deviceId,
      capabilities: ["read" as const],
      revoke: false,
      signal: controller.signal,
      confirm: async (member: { ownerId: string; ownerName: string }, policyVersion: string) => {
        assert.deepEqual(member, owner);
        assert.equal(seen.at(-1)?.type, "device.pair");
        await assert.rejects(stat(join(home, "identity.json")), { code: "ENOENT" });
        version = policyVersion;
        confirmed += 1;
        return true;
      },
      ready: () => controller.abort(),
    };

    assert.equal(await runDesktopDevice({ ...options, pairCode: code }), "declined");
    assert.equal(confirmed, 0);
    assert.equal(seen.length, 1);
    assert.equal(seen[0]?.type, "device.pair");
    actualOwner = owner;
    assert.equal(await runDesktopDevice({ ...options, pairCode: code }), "stopped");
    assert.equal(confirmed, 1);
    assert.match(version, /^[a-f0-9]{64}$/);
    assert(seen.at(-1)?.type === "device.hello");
    assert.equal((await stat(join(home, "identity.json"))).mode & 0o777, 0o600);

    const after = {
      ...options,
      signal: new AbortController().signal,
      policyVersion: version,
    };
    const sent = seen.length;
    assert.equal(await runDesktopDevice({ ...after, root: otherRoot }), "changed");
    assert.equal(await runDesktopDevice({ ...after, ownerId: randomUUID() }), "auth");
    assert.equal(await runDesktopDevice({ ...after, origin: "http://127.0.0.1:3917" }), "invalid");
    assert.equal(seen.length, sent);

    const interrupted = await runDesktopDevice({
      ...after,
      ready: () => closeTransport?.(),
    });
    assert.equal(interrupted, "offline");
    const resumed = new AbortController();
    assert.equal(
      await runDesktopDevice({
        ...after,
        signal: resumed.signal,
        ready: () => resumed.abort(),
      }),
      "stopped",
    );
    const hello = seen.at(-1);
    assert(hello?.type === "device.hello" && "credential" in hello);
    assert.equal(hello.deviceId, deviceId);
    assert.equal(hello.credential, credential);

    const sibling = join(temp, "slots", randomUUID());
    await mkdir(sibling, { mode: 0o700 });
    await writeFile(join(sibling, "identity.json"), await readFile(join(home, "identity.json")), {
      mode: 0o600,
    });
    assert.equal(
      await runDesktopDevice({ ...after, home: sibling, deviceId: randomUUID(), revoke: true }),
      "auth",
    );
    assert.equal(
      await runDesktopDevice({ ...after, root: join(temp, "missing"), revoke: true }),
      "revoked",
    );
    assert.equal(seen.at(-1)?.type, "device.revoke");
    await assert.rejects(stat(join(home, "identity.json")), { code: "ENOENT" });
    assert((await stat(join(sibling, "identity.json"))).isFile());
  },
);

test(
  "命令行网站清除只接受配对设备中明确列出的网站，组合非法参数不写撤销标记",
  { skip: process.platform !== "darwin" || process.getuid?.() === 0 },
  async (t) => {
    const { deviceState } = await import("./state.ts");
    const temp = await mkdtemp(join(await realpath(tmpdir()), "minibot-device-cli-browser-"));
    t.after(() => rm(temp, { recursive: true, force: true }));
    const root = join(temp, "files");
    const home = join(temp, "identity");
    await mkdir(root, { mode: 0o700 });
    await mkdir(home, { mode: 0o700 });
    const deviceId = randomUUID();
    const origin = "https://team.example";
    const state = deviceState(home);
    state.save({ origin, deviceId, ...owner, credential });

    async function execute(args: string[]) {
      const cli = spawn(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          "import {runDevice} from " +
            JSON.stringify(new URL("./main.ts", import.meta.url).href) +
            "; await runDevice(process.argv.slice(1));",
          "--",
          "--server",
          origin,
          "--root",
          root,
          "--browser-site",
          "https://example.com",
          ...args,
        ],
        {
          env: { ...process.env, MINIBOT_DEVICE_HOME: home },
          stdio: ["ignore", "pipe", "pipe"],
        },
      );
      let output = "";
      cli.stdout.on("data", (value) => {
        output += String(value);
      });
      cli.stderr.on("data", (value) => {
        output += String(value);
      });
      const [status] = await once(cli, "close");
      return { status, output };
    }

    const denied = await execute(["--browser-clear", "https://other.example", "--revoke"]);
    assert.equal(denied.status, 1);
    assert.match(denied.output, /请指定已配对设备及其 --browser-site/);
    assert.equal(state.isRevoked(deviceId), false);

    const cleared = await execute(["--browser-clear", "https://example.com/"]);
    assert.equal(cleared.status, 0, cleared.output);
    assert.match(cleared.output, /请重新启动设备进程，原有授权将失效。/);
    assert.equal(state.load()?.deviceId, deviceId);
    assert(!cleared.output.includes(credential));
  },
);
