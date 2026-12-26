/**
 * runner 握手时的鉴权：认出 `hello` 来自哪台机器，或者把一台新机器登记进 `machines` 表（PRD D-5）。hub 收到 `hello` 后调用 `admit`。
 *
 * - 已经加入的机器用机器凭证证明自己：server 只存凭证的 SHA-256（`machines.credential_hash`），比较用恒定时间的比较。
 *   机器被移除时行删掉，凭证随之作废。是不是主机以表里的 `is_host` 为准，不看 `hello.host`。
 * - 新机器用加入密钥加入：server 生成一份机器凭证，存哈希、把凭证本身随 `welcome` 发给 runner，只发这一次。
 *   报的机器 id 已经有一台机器时拒绝：拿到加入密钥不等于能顶替已有的机器。
 * - 主机 runner 用的不是团队的加入密钥，是 server 每次启动时生成、只交给自己拉起的那个子进程的主机加入密钥（`hostKey`）。
 *   用团队的加入密钥不能以主机加入；用主机加入密钥加入的一定是主机。主机换了机器 id 时（数据目录被清掉、换了 `MINIBOT_HOME`），
 *   新的这台接替表里原来的主机：Bot 改挂过来，成员改过的名称带过来，原来那一行删掉，原来那份凭证随之作废。
 *
 * 加入密钥只用在新机器加入这一刻：更换加入密钥之后，已经加入的机器照常用机器凭证连接。
 * 凭证和密钥都不打印。
 */
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { type Hello, REJECT_REASON } from "@minibot/protocol";
import type { Db } from "#core/db/client.ts";
import { type Admission, storable } from "#core/hub/hub.ts";
import type { Events } from "#core/ws/events.ts";
import {
  deleteMachines,
  findCredential,
  hasNamesake,
  insertMachine,
  moveBots,
  otherHosts,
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
 * 创建握手鉴权这一层，它的 `admit` 交给 `createHub`。一个 server 进程只建一个（`app.ts`）。
 * @param deps `joinKey` 取现在生效的团队加入密钥，每次有新机器加入时调用一次，所以更换后立刻按新的核对；
 *   `hostKey` 是主机加入密钥，只交给 server 自己拉起的主机 runner；`events` 用来在新机器登记好、主机接替之后往网页发 `changed`
 */
export function createMachineAuthService(deps: {
  db: Db;
  events: Events;
  joinKey: () => string;
  hostKey: string;
}) {
  const { db, events, joinKey, hostKey } = deps;

  async function reconnect(hello: Hello, credential: string): Promise<Admission> {
    const row = await findCredential(db, hello.machineId);
    if (!row) return { ok: false, reason: REJECT_REASON.unknown };
    // 存的是十六进制的哈希，长度固定，直接比两段哈希的字节。
    const ok = timingSafeEqual(
      Buffer.from(hashCredential(credential), "hex"),
      Buffer.from(row.hash, "hex"),
    );
    if (!ok) return { ok: false, reason: REJECT_REASON.credential };
    return { ok: true, hello: { ...hello, host: row.isHost } };
  }

  async function join(hello: Hello, key: string): Promise<Admission> {
    const host = sameSecret(key, hostKey);
    if (!host && !sameSecret(key, joinKey())) return { ok: false, reason: REJECT_REASON.joinKey };
    if (!host && hello.host) return { ok: false, reason: REJECT_REASON.notHost };
    const credential = newCredential();
    const id = hello.machineId;
    const at = new Date();
    const result = await db.transaction(async (tx) => {
      const replaced = host ? await otherHosts(tx, id) : [];
      const inserted = await insertMachine(tx, {
        id,
        // 文字来自 runner，存不进数据库的字符（0 字节等）去掉，不然这台机器一直加入不了。
        name: replaced[0]?.name ?? storable(hello.name),
        os: storable(hello.os),
        arch: storable(hello.arch),
        runnerVersion: storable(hello.version),
        isHost: host,
        credentialHash: hashCredential(credential),
        lastSeenAt: at,
      });
      if (!inserted) return undefined;
      let movedBots = 0;
      if (replaced.length > 0) {
        const old = replaced.map((machine) => machine.id);
        movedBots = await moveBots(tx, old, id);
        await deleteMachines(tx, old);
      }
      const namesake = host ? false : await hasNamesake(tx, hello.name, id);
      return { movedBots, namesake };
    });
    if (!result) return { ok: false, reason: REJECT_REASON.taken };
    console.log(`新机器加入：${hello.name}（${id}）${host ? "，是主机" : ""}`);
    if (result.namesake)
      console.log(
        `已经有一台叫「${hello.name}」的机器。如果是同一台机器重装系统或删了数据目录后重新加入，原来那条记录不会再连上，请在网页的「机器」里移除它。`,
      );
    events.publish({ type: "changed", resource: "machines" });
    if (result.movedBots > 0) events.publish({ type: "changed", resource: "bots" });
    return { ok: true, hello: { ...hello, host }, credential };
  }

  return {
    /**
     * 认一条 `hello`：带机器凭证的按凭证认，不带的按加入密钥（或主机加入密钥）当成新机器登记。
     * @returns 接受时 `hello.host` 已换成表里记的值，新机器还带着发给它的凭证；拒绝时带着 `REJECT_REASON` 里的原因。
     *   查库或写库出错时 Promise 失败，这时不该把 runner 当成被拒绝（它下次重连还能成功）
     */
    admit(hello: Hello): Promise<Admission> {
      if (hello.credential !== undefined) return reconnect(hello, hello.credential);
      return join(hello, hello.joinKey ?? "");
    },
  };
}
