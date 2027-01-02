/**
 * 设备通道只认设备配对码和凭证。数据库保存所有权及策略版本，每台设备在本进程只有一条已认证连接。
 * 同一个设备的认证、策略写入和撤销按顺序执行，提交后的回调先于下一次认证或策略写入。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  deviceClientSchema,
  PROTOCOL_VERSION,
  type DeviceCapability,
  type TaskDeviceTarget,
  withinTaskDevices,
  type DeviceClientMessage,
  type DeviceServerMessage,
} from "@minibot/protocol";
import type { Device, DevicePairing, updateDeviceSchema } from "@minibot/protocol/api";
import type { WebSocket } from "ws";
import type { z } from "zod";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { availableCapabilities } from "./capabilities.ts";
import {
  clearExpiredPairs,
  consumePair,
  findOwner,
  findPair,
  hasPairLimit,
  insertDevice,
  insertPair,
  listVisibleDevices,
  lockDevice,
  saveDevice,
  type DeviceRow,
} from "./identity.repository.ts";

const PAIR_TTL = 5 * 60_000;
const PAIR_LIMIT = 5;
const HELLO_TTL = 10_000;
const CONFIRM_TTL = 120_000;
const PING_INTERVAL = 30_000;
const HEARTBEAT_TTL = 2 * PING_INTERVAL;
const FRAME_BURST = 64;
const FRAMES_PER_MS = 32 / 1000;
const MAX_BUFFERED = 1024 * 1024;

type Hello = Extract<DeviceClientMessage, { type: "device.hello" }>;
type Result = Extract<DeviceClientMessage, { type: "device.result" | "device.prepared" }>;
type RejectReason = Extract<DeviceServerMessage, { type: "device.reject" }>["reason"];
type Owner = { id: string; name: string };
type PolicyDevice = Pick<
  DeviceRow,
  "id" | "ownerId" | "os" | "shared" | "paused" | "policy" | "enabled"
>;
type Update = z.infer<typeof updateDeviceSchema>;

type Phase =
  | { kind: "initial" }
  | { kind: "checking" }
  | { kind: "offered"; codeHash: string; ownerId: string }
  | { kind: "ready"; device: PolicyDevice; revoking?: true }
  | { kind: "closed" };

type Connection = {
  ws: WebSocket;
  phase: Phase;
  ownerId?: string;
  expiresAt: number;
  timer?: NodeJS.Timeout;
  frameTokens: number;
  frameTime: number;
};

class Rejected extends Error {
  readonly reason: RejectReason;

  constructor(reason: RejectReason) {
    super(reason);
    this.reason = reason;
  }
}

const changed = { type: "changed", resource: "devices" } as const;
const secret = () => randomBytes(32).toString("base64url");
const hash = (value: string) => createHash("sha256").update(value).digest("hex");

function validSecret(value: string): boolean {
  return value.length === 43 && Buffer.from(value, "base64url").toString("base64url") === value;
}

function matchesCredential(credential: string, stored: string): boolean {
  const expected = Buffer.from(stored, "hex");
  return expected.length === 32 && timingSafeEqual(Buffer.from(hash(credential), "hex"), expected);
}

function sameCapabilities(first: DeviceCapability[], second: DeviceCapability[]): boolean {
  return first.length === second.length && first.every((capability) => second.includes(capability));
}

function ownerFields(owner: Owner) {
  return { ownerId: owner.id, ownerName: owner.name.replace(/[\p{Cc}\p{Cf}]/gu, "\uFFFD") };
}

function pairOrigin(serverUrl: string): string {
  const url = URL.parse(serverUrl);
  // 设备的明文连接只能直连数字回环地址，不能依赖设备上的域名解析。
  if (url?.protocol === "http:" && url.hostname === "localhost") url.hostname = "127.0.0.1";
  const loopback = url?.hostname === "127.0.0.1" || url?.hostname === "[::1]";
  if (
    !url ||
    serverUrl.trim() !== serverUrl ||
    /[\\\p{Cc}\p{Cf}]/u.test(serverUrl) ||
    (url.protocol !== "https:" && !(url.protocol === "http:" && loopback)) ||
    url.username ||
    url.password ||
    url.href !== url.origin + "/"
  )
    throw new AppError("invalid", "设备接入地址必须是 HTTPS 站点或本机回环 HTTP 地址");
  return url.origin;
}

function present(row: DeviceRow, memberId: string, online: boolean): Device {
  const { id, name, os, shared, paused } = row;
  return {
    id,
    name,
    os,
    shared,
    paused,
    online,
    available: online ? availableCapabilities(row, memberId, true) : [],
    ...(row.ownerId === memberId && {
      owner: {
        root: row.policy.root,
        version: row.version,
        capabilities: [...row.policy.capabilities],
        enabled: [...row.enabled],
        ...(row.policy.computerApps && { computerApps: [...row.policy.computerApps] }),
        ...(row.policy.browserSites && { browserSites: [...row.policy.browserSites] }),
      },
    }),
  };
}

function connectedDevice(row: DeviceRow): PolicyDevice {
  const { id, ownerId, os, shared, paused, policy, enabled } = row;
  return { id, ownerId, os, shared, paused, policy, enabled };
}

function notify(callback: (deviceId: string) => void, deviceId: string): void {
  try {
    callback(deviceId);
  } catch {
    // 回调出错时仍须关闭或替换连接，错误对象可能带私有请求参数。
    console.error("更新设备连接或策略状态出错");
  }
}

/** 创建设备身份服务。回调须同步更新操作状态，异步收尾由回调自己处理。整个 server 进程只创建一个实例。 */
export function createDeviceIdentity({
  db,
  events,
  onConnect,
  onDisconnect,
  onPolicy,
  onMessage,
}: {
  db: Db;
  events: Events;
  onDisconnect: (deviceId: string) => void;
  onPolicy: (deviceId: string) => void;
  onMessage: (deviceId: string, message: Result) => void;
  onConnect: (deviceId: string) => void;
}) {
  const connections = new Set<Connection>();
  const current = new Map<string, Connection>();
  const writing = new Map<string, Promise<void>>();
  const policyWrites = new Map<string, Promise<void>>();

  async function exclusive<T>(
    id: string,
    execute: (markPolicyWrite: () => void) => Promise<T>,
  ): Promise<T> {
    const previous = writing.get(id);
    let release!: () => void;
    const promise = new Promise<void>((resolve) => {
      release = resolve;
    });
    writing.set(id, promise);
    try {
      await previous;
      return await execute(() => policyWrites.set(id, promise));
    } finally {
      if (writing.get(id) === promise) writing.delete(id);
      policyWrites.delete(id);
      release();
    }
  }

  function publish(device: Pick<DeviceRow, "ownerId" | "shared">): void {
    if (device.shared) events.publish(changed);
    else events.publishToMember(device.ownerId, changed);
  }

  function detach(connection: Connection, publishChange = true): void {
    const phase = connection.phase;
    connection.phase = { kind: "closed" };
    clearTimeout(connection.timer);
    connections.delete(connection);
    if (phase.kind !== "ready" || current.get(phase.device.id) !== connection) return;
    current.delete(phase.device.id);
    notify(onDisconnect, phase.device.id);
    if (publishChange) publish(phase.device);
  }

  function close(connection: Connection, reason?: RejectReason, publishChange = true): void {
    detach(connection, publishChange);
    const { ws } = connection;
    if (ws.readyState !== ws.OPEN) return;
    if (ws.bufferedAmount >= MAX_BUFFERED) return ws.terminate();
    if (reason) ws.send(JSON.stringify({ type: "device.reject", reason }));
    ws.close(1008);
  }

  function alive(connection: Connection): boolean {
    return (
      connection.ws.readyState === connection.ws.OPEN && performance.now() < connection.expiresAt
    );
  }

  function requireHandshake(connection: Connection): void {
    if (connection.phase.kind !== "checking" || !alive(connection)) throw new Rejected("auth");
  }

  function setHandshakeTimeout(connection: Connection, ttl: number): void {
    clearTimeout(connection.timer);
    connection.expiresAt = performance.now() + ttl;
    connection.timer = setTimeout(() => close(connection, "auth"), ttl);
    connection.timer.unref();
  }

  function accept(connection: Connection, row: DeviceRow, owner: Owner, credential?: string): void {
    requireHandshake(connection);
    const previous = current.get(row.id);
    if (previous) close(previous, undefined, false);
    clearTimeout(connection.timer);
    connection.expiresAt = performance.now() + HEARTBEAT_TTL;
    connection.phase = { kind: "ready", device: connectedDevice(row) };
    current.set(row.id, connection);
    connection.timer = setInterval(() => {
      if (alive(connection)) connection.ws.ping();
      else {
        detach(connection);
        connection.ws.terminate();
      }
    }, PING_INTERVAL);
    connection.timer.unref();
    const welcome: DeviceServerMessage = {
      type: "device.welcome",
      deviceId: row.id,
      ...ownerFields(owner),
      ...(credential && { credential }),
    };
    connection.ws.send(JSON.stringify(welcome));
    notify(onConnect, row.id);
    publish(row);
  }

  async function offer(connection: Connection, code: string): Promise<void> {
    if (!validSecret(code)) throw new Rejected("auth");
    const codeHash = hash(code);
    const pair = await db.transaction(async (tx) => {
      const available = await findPair(tx, codeHash);
      requireHandshake(connection);
      if (!available) throw new Rejected("auth");
      connection.ownerId = available.owner.id;
      return available;
    });
    requireHandshake(connection);
    if (pair.expiresAt.getTime() <= Date.now()) throw new Rejected("auth");
    const ownerId = pair.owner.id;
    connection.phase = { kind: "offered", ownerId, codeHash };
    // 设备需要等操作者核对所有者，但确认时间不能超过配对码的有效期。
    setHandshakeTimeout(connection, Math.min(CONFIRM_TTL, pair.expiresAt.getTime() - Date.now()));
    const message: DeviceServerMessage = { type: "device.owner", ...ownerFields(pair.owner) };
    connection.ws.send(JSON.stringify(message));
  }

  async function register(
    connection: Connection,
    hello: Hello,
    ownerId: string,
    codeHash: string,
  ): Promise<void> {
    const credential = secret();
    const { deviceId, name, os, policy } = hello;
    const registration = await db.transaction(async (tx) => {
      const owner = await findOwner(tx, ownerId, true);
      requireHandshake(connection);
      if (!owner || !(await consumePair(tx, ownerId, codeHash))) throw new Rejected("auth");
      requireHandshake(connection);
      const row = await insertDevice(tx, {
        id: deviceId,
        ownerId,
        name,
        os,
        policy,
        enabled: policy.capabilities,
        credentialHash: hash(credential),
      });
      if (!row) throw new Rejected("auth");
      requireHandshake(connection);
      return { row, owner };
    });
    accept(connection, registration.row, registration.owner, credential);
  }

  async function reconnect(
    connection: Connection,
    hello: Hello,
    credential: string,
    markPolicyWrite: () => void,
  ): Promise<void> {
    if (!validSecret(credential)) throw new Rejected("auth");
    const { deviceId, name, os, policy } = hello;
    const authentication = await db.transaction(async (tx) => {
      const stored = await lockDevice(tx, deviceId);
      requireHandshake(connection);
      if (!stored || !matchesCredential(credential, stored.credentialHash))
        throw new Rejected("auth");
      if (stored.revokedAt) throw new Rejected("revoked");
      connection.ownerId = stored.ownerId;
      const owner = await findOwner(tx, stored.ownerId);
      requireHandshake(connection);
      if (!owner) throw new Rejected("auth");
      const policyChanged = stored.policy.version !== policy.version;
      if (
        !policyChanged &&
        (stored.policy.root !== policy.root ||
          !sameCapabilities(stored.policy.capabilities, policy.capabilities) ||
          JSON.stringify(stored.policy.computerApps) !== JSON.stringify(policy.computerApps) ||
          JSON.stringify(stored.policy.browserSites) !== JSON.stringify(policy.browserSites))
      )
        throw new Rejected("invalid");
      if (!policyChanged && stored.name === name && stored.os === os)
        return { row: stored, owner, policyChanged };
      if (policyChanged) markPolicyWrite();
      const row = await saveDevice(tx, deviceId, {
        name,
        os,
        ...(policyChanged && {
          policy,
          enabled: stored.enabled.filter((capability) => policy.capabilities.includes(capability)),
          version: stored.version + 1,
        }),
      });
      requireHandshake(connection);
      return { row, owner, policyChanged };
    });
    if (authentication.policyChanged) {
      notify(onPolicy, deviceId);
      const previous = current.get(deviceId);
      if (previous) close(previous, undefined, false);
      if (!alive(connection) || connection.phase.kind !== "checking") publish(authentication.row);
    }
    accept(connection, authentication.row, authentication.owner);
  }

  async function revoke(deviceId: string, ownerId: string, connection?: Connection): Promise<void> {
    await exclusive(deviceId, async (markPolicyWrite) => {
      const row = await db.transaction(async (tx) => {
        const device = await lockDevice(tx, deviceId, ownerId);
        const active = current.get(deviceId);
        if (connection && active && active !== connection) throw new Rejected("revoked");
        if (!device || device.revokedAt) throw new AppError("not-found", "没有这台设备");
        markPolicyWrite();
        return saveDevice(tx, deviceId, { revokedAt: new Date(), version: device.version + 1 });
      });
      notify(onPolicy, deviceId);
      const existing = current.get(deviceId) ?? connection;
      if (existing) close(existing, "revoked", false);
      publish(row);
    });
  }

  async function dispatch(connection: Connection, data: string, binary: boolean): Promise<void> {
    const phase = connection.phase;
    if (phase.kind === "closed") return;
    if (phase.kind === "ready" && phase.revoking) return;
    if (!alive(connection) || binary) throw new Rejected("invalid");
    const now = performance.now();
    connection.frameTokens = Math.min(
      FRAME_BURST,
      connection.frameTokens + (now - connection.frameTime) * FRAMES_PER_MS,
    );
    connection.frameTime = now;
    if (connection.frameTokens < 1) throw new Rejected("busy");
    connection.frameTokens--;
    let raw: unknown;
    try {
      raw = JSON.parse(data);
    } catch {
      // 设备协议只接受 JSON 文本，拒绝时无须展示内容。
      throw new Rejected("invalid");
    }
    const parsed = deviceClientSchema.safeParse(raw);
    if (!parsed.success) throw new Rejected("invalid");
    const message = parsed.data;
    if (phase.kind === "ready") {
      const { id, ownerId } = phase.device;
      if (current.get(id) !== connection) throw new Rejected("auth");
      if (message.type === "device.result" || message.type === "device.prepared") {
        const write = policyWrites.get(id);
        if (write) {
          // 记录提交后的策略回调先作废旧操作，再由业务层处理回执。
          await write;
          if (current.get(id) !== connection || !alive(connection) || phase.revoking) return;
        }
        await onMessage(id, message);
      } else if (message.type === "device.revoke") {
        phase.revoking = true;
        await revoke(id, ownerId, connection);
      } else throw new Rejected("invalid");
      return;
    }
    if ("protocol" in message && message.protocol !== PROTOCOL_VERSION)
      throw new Rejected("upgrade");
    if (message.type === "device.pair" && phase.kind === "initial") {
      connection.phase = { kind: "checking" };
      return offer(connection, message.code);
    }
    if (message.type !== "device.hello") throw new Rejected("invalid");
    if (
      ![message.name, message.os, message.policy.root].every(
        (value) => Buffer.from(value).toString() === value,
      )
    )
      throw new Rejected("invalid");
    connection.phase = { kind: "checking" };
    if (
      "code" in message &&
      phase.kind === "offered" &&
      validSecret(message.code) &&
      hash(message.code) === phase.codeHash
    )
      return exclusive(message.deviceId, () =>
        register(connection, message, phase.ownerId, phase.codeHash),
      );
    if ("credential" in message && phase.kind === "initial")
      return exclusive(message.deviceId, (markPolicyWrite) =>
        reconnect(connection, message, message.credential, markPolicyWrite),
      );
    throw new Rejected("auth");
  }

  function online(deviceId: string): boolean {
    const connection = current.get(deviceId);
    return connection !== undefined && alive(connection);
  }

  return {
    /** 接管已通过设备入口传输校验的连接。收到欢迎消息前不能交换操作消息。 */
    attach(ws: WebSocket): void {
      const connection: Connection = {
        ws,
        phase: { kind: "initial" },
        expiresAt: 0,
        frameTokens: FRAME_BURST,
        frameTime: performance.now(),
      };
      connections.add(connection);
      setHandshakeTimeout(connection, HELLO_TTL);
      ws.on("message", (data, binary) => {
        void dispatch(connection, String(data), binary).catch((error: unknown) => {
          if (!(error instanceof Rejected)) console.error("处理设备连接消息出错");
          close(connection, error instanceof Rejected ? error.reason : "invalid");
        });
      });
      ws.on("pong", () => {
        if (connection.phase.kind === "ready" && alive(connection))
          connection.expiresAt = performance.now() + HEARTBEAT_TTL;
      });
      ws.on("error", () => {
        // 错误发生在设备通道上，先作废身份，网络错误不记录消息内容。
        detach(connection);
        ws.terminate();
      });
      ws.on("close", () => detach(connection));
    },

    /** 仅当前已认证且心跳仍有效的连接算在线。 */
    online,

    /** 写入触发消息前核对每一台目标。统一报错，避免探测其他成员的私人设备。 */
    checkDevices(memberId: string, deviceTargets: TaskDeviceTarget[], direct: boolean): void {
      for (const { deviceId: id, capabilities } of deviceTargets) {
        const connection = current.get(id);
        const available =
          connection?.phase.kind === "ready"
            ? availableCapabilities(connection.phase.device, memberId, direct)
            : [];
        if (
          connection?.phase.kind !== "ready" ||
          connection.phase.revoking ||
          !alive(connection) ||
          policyWrites.has(id) ||
          !capabilities.every((value) => available.includes(value))
        )
          throw new AppError("conflict", "设备不可用，请到「设备」页检查状态和权限。");
      }
    },

    /** 派发时只向有可用个人设备的成员声明电脑工具。实际权限在操作和领取时重新核对。 */
    computerAvailable(ownerId: string, deviceTargets?: TaskDeviceTarget[]): boolean {
      for (const connection of current.values()) {
        if (connection.phase.kind !== "ready" || connection.phase.revoking || !alive(connection))
          continue;
        const { device } = connection.phase;
        if (
          withinTaskDevices(deviceTargets, device.id, "computer") &&
          !policyWrites.has(device.id) &&
          availableCapabilities(device, ownerId, true).includes("computer") &&
          device.policy.computerApps?.length
        )
          return true;
      }
      return false;
    },

    /** 只向当前连接排队。准备和执行指令还须符合有效期和当前策略，返回 false 表示没有发送。 */
    send(deviceId: string, message: DeviceServerMessage): boolean {
      const connection = current.get(deviceId);
      if (connection?.phase.kind !== "ready" || !alive(connection) || connection.phase.revoking)
        return false;
      if (message.type === "device.prepare" || message.type === "device.execute") {
        const { device } = connection.phase;
        const now = Date.now();
        if (
          message.deviceId !== deviceId ||
          message.policyVersion !== device.policy.version ||
          policyWrites.has(deviceId) ||
          message.expiresAt <= now ||
          (message.type === "device.execute" && message.deadline <= now) ||
          device.paused ||
          !device.enabled.includes(message.operation.action)
        )
          return false;
      }
      if (connection.ws.bufferedAmount >= MAX_BUFFERED) {
        close(connection);
        return false;
      }
      connection.ws.send(JSON.stringify(message));
      return true;
    },

    /** 为可信的对外站点地址签发短时一次码。同一成员最多同时持有五个未消费码。 */
    async pair(memberId: string, serverUrl: string): Promise<DevicePairing> {
      const origin = pairOrigin(serverUrl);
      const code = secret();
      const expiresAt = await db.transaction(async (tx) => {
        if (!(await findOwner(tx, memberId, true)))
          throw new AppError("unauthenticated", "请先登录");
        await clearExpiredPairs(tx, memberId);
        if (await hasPairLimit(tx, memberId, PAIR_LIMIT))
          throw new AppError("too-many", "有效配对码过多，请使用已有配对码或等它过期");
        const expiry = Date.now() + PAIR_TTL;
        await insertPair(tx, {
          ownerId: memberId,
          codeHash: hash(code),
          expiresAt: new Date(expiry),
        });
        return expiry;
      });
      return { code, expiresAt, serverUrl: origin };
    },

    /** 私人设备仅所有者可见，所有者管理字段不会出现在共享设备的公开响应里。 */
    async list(memberId: string): Promise<Device[]> {
      return (await listVisibleDevices(db, memberId)).map((row) =>
        present(row, memberId, online(row.id)),
      );
    },

    /** 仅所有者能以当前版本更新。实际变更提交后，同步作废旧策略所授权的操作。 */
    async update(memberId: string, deviceId: string, body: Update): Promise<Device> {
      return exclusive(deviceId, async (markPolicyWrite) => {
        const updated = await db.transaction(async (tx) => {
          const before = await lockDevice(tx, deviceId, memberId);
          if (!before || before.revokedAt) throw new AppError("not-found", "没有这台设备");
          const { version, shared, paused, enabled } = body;
          if (before.version !== version)
            throw new AppError("conflict", "设备策略已变化，请刷新后再试");
          if (!enabled.every((capability) => before.policy.capabilities.includes(capability)))
            throw new AppError("invalid", "启用的能力超出设备本机策略");
          if (
            before.shared === shared &&
            before.paused === paused &&
            sameCapabilities(before.enabled, enabled)
          )
            return { row: before };
          markPolicyWrite();
          return {
            row: await saveDevice(tx, deviceId, { shared, paused, enabled, version: version + 1 }),
            before,
          };
        });
        const { row, before } = updated;
        if (before) {
          const connection = current.get(deviceId);
          if (connection?.phase.kind === "ready") connection.phase.device = connectedDevice(row);
          notify(onPolicy, deviceId);
          publish({ ownerId: row.ownerId, shared: before.shared || row.shared });
        }
        return present(row, memberId, online(deviceId));
      });
    },

    /** 所有者解绑后立即作废凭证、停止当前连接及操作，设备 ID 保留以防重用。 */
    remove(memberId: string, deviceId: string): Promise<void> {
      return revoke(deviceId, memberId);
    },

    /** 账号删除提交后按原归属关闭连接。共享列表也须刷新，因为账号删除级联移除离线设备。 */
    disconnectOwner(memberId: string): void {
      for (const connection of connections) {
        if (connection.ownerId !== memberId) continue;
        if (connection.phase.kind === "ready") notify(onPolicy, connection.phase.device.id);
        close(connection, "revoked", false);
      }
      events.publish(changed);
    },
  };
}
