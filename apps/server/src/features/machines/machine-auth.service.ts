/**
 * 核验 Runner 的机器凭证，或使用部署者的密钥登记工作环境。Hub 只接纳已获工作环境授权的身份。
 * 主机身份和远端工作环境分开验证。主机报告新 ID 时暂停旧环境，保留原身份、凭证及 Bot 关联供恢复。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type Hello, REJECT_REASON } from "@minibot/protocol";
import type { Db } from "#core/db/client.ts";
import { type Admission, storable } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import { assignDefaultWorkspace, lockHostBotCreated } from "#features/bots/bots.repository.ts";
import {
  enableWorkspace,
  findCredential,
  hasNamesake,
  hasOtherHost,
  insertMachine,
  suspendHostWorkspaces,
} from "./machines.repository.ts";

const sha256 = (text: string): Buffer => createHash("sha256").update(text).digest();

// 生成一份机器凭证：32 个随机字节的 base64url。
const newCredential = (): string => randomBytes(32).toString("base64url");

/** 机器凭证存进数据库的样子：SHA-256 的十六进制。凭证本身是 256 位随机数，不需要加盐或慢哈希。 */
export const hashCredential = (credential: string): string => sha256(credential).toString("hex");

/**
 * 恒定时间地比较两个字符串：先各自取 SHA-256 再比，耗时不随内容和长度变化。
 * @returns 两者完全相同时为真
 */
export function sameSecret(a: string, b: string): boolean {
  return timingSafeEqual(sha256(a), sha256(b));
}

/**
 * 创建供 Hub 使用的工作环境鉴权。
 * @param deps `hostKey` 只交给 Server 拉起的主机 Runner；`workspaceKey` 由部署者配置给额外工作环境。
 *   `joinKey` 用于识别旧版团队加入请求，并防止同一把密钥兼任工作环境密钥。
 */
export function createMachineAuthService(deps: {
  db: Db;
  events: Events;
  joinKey: () => string;
  hostKey: string;
  workspaceKey?: string | undefined;
}) {
  const { db, events, joinKey, hostKey, workspaceKey } = deps;

  function authorizedKey(key: string | undefined): boolean {
    return (
      key !== undefined &&
      workspaceKey !== undefined &&
      workspaceKey.trim() !== "" &&
      sameSecret(key, workspaceKey) &&
      !sameSecret(key, joinKey())
    );
  }

  function publishWorkspaceChange(): void {
    events.publish({ type: "changed", resource: "machines" });
    events.publish({ type: "changed", resource: "bots" });
  }

  async function reconnect(
    hello: Hello,
    credential: string,
    key: string | undefined,
  ): Promise<Admission> {
    const id = hello.machineId;
    const row = await findCredential(db, id);
    if (!row) return { ok: false, reason: REJECT_REASON.unknown };
    if (!sameSecret(hashCredential(credential), row.hash))
      return { ok: false, reason: REJECT_REASON.credential };
    if (!row.workspace) {
      if (!row.isHost && !authorizedKey(key)) return { ok: false, reason: REJECT_REASON.workspace };
      const restored = await db.transaction(async (tx) => {
        if (row.isHost) await lockHostBotCreated(tx);
        if (!(await enableWorkspace(tx, id, row.hash))) return false;
        if (row.isHost) await assignDefaultWorkspace(tx, id);
        return true;
      });
      if (!restored) return { ok: false, reason: REJECT_REASON.unknown };
      publishWorkspaceChange();
    }
    return { ok: true, hello: { ...hello, host: row.isHost } };
  }

  async function join(hello: Hello, key: string | undefined): Promise<Admission> {
    const host = hello.joinKey !== undefined && sameSecret(hello.joinKey, hostKey);
    if (!host && hello.host) return { ok: false, reason: REJECT_REASON.notHost };
    if (!host && !authorizedKey(key)) {
      const legacy = hello.joinKey !== undefined && sameSecret(hello.joinKey, joinKey());
      return {
        ok: false,
        reason: key !== undefined || legacy ? REJECT_REASON.workspace : REJECT_REASON.joinKey,
      };
    }
    const credential = newCredential();
    const id = hello.machineId;
    const name = storable(hello.name);
    const result = await db.transaction(async (tx) => {
      if (host) {
        await lockHostBotCreated(tx);
        if (await hasOtherHost(tx, id)) {
          return { kind: "host-recovery", suspended: await suspendHostWorkspaces(tx) } as const;
        }
      }
      const inserted = await insertMachine(tx, {
        id,
        name,
        os: storable(hello.os),
        arch: storable(hello.arch),
        runnerVersion: storable(hello.version),
        isHost: host,
        workspace: true,
        credentialHash: hashCredential(credential),
        lastSeenAt: new Date(),
      });
      if (!inserted) return { kind: "taken" } as const;
      const assigned = host ? await assignDefaultWorkspace(tx, id) : 0;
      const namesake = !host && (await hasNamesake(tx, name, id));
      return { kind: "registered", assigned, namesake } as const;
    });
    if (result.kind === "taken") return { ok: false, reason: REJECT_REASON.taken };
    if (result.kind === "host-recovery") {
      if (result.suspended) publishWorkspaceChange();
      return { ok: false, reason: REJECT_REASON.hostRecovery };
    }
    console.log(`工作环境接入：${name}（${id}）${host ? "，是主机" : ""}`);
    if (result.namesake)
      console.log(`已有同名工作环境「${name}」，请核对原工作环境及它的 Bot 是否需要迁移。`);
    events.publish({ type: "changed", resource: "machines" });
    if (result.assigned > 0) events.publish({ type: "changed", resource: "bots" });
    const { joinKey: _key, ...identity } = hello;
    return { ok: true, hello: { ...identity, host }, credential };
  }

  return {
    /**
     * 核验 Runner 来自已登记的工作环境，或登记部署者指定的新工作环境。
     * @returns 接受时使用数据库中的主机身份，不下传部署密钥；新机器另带只发送一次的机器凭证。
     *   拒绝时带有供 Runner 显示的原因，查库失误则让连接按服务端错误处理。
     */
    admit(hello: Hello): Promise<Admission> {
      const { workspaceKey: key, ...identity } = hello;
      if (identity.credential !== undefined) return reconnect(identity, identity.credential, key);
      return join(identity, key);
    },
  };
}
