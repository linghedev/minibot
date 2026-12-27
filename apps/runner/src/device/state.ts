/** 身份、撤销标记和收据保存在独占目录。收据在任何动作前独占创建并同步到磁盘，崩溃后不能重放。 */
import { randomUUID } from "node:crypto";
import {
  closeSync,
  constants,
  existsSync,
  fstatSync,
  fsyncSync,
  lstatSync,
  mkdirSync,
  openSync,
  readFileSync,
  renameSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { deviceOutcomeSchema, type DeviceOutcome } from "@minibot/protocol";

const privateFlags = process.platform === "darwin" ? 0x20000000 : constants.O_NOFOLLOW;
const digestPattern = /^[a-f0-9]{64}$/;
const uuidPattern = /^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/i;

/** 配对码和凭证必须是规范编码的 32 字节值，避免接受旧 Runner 的加入密钥。 */
export function validDeviceSecret(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length === 43 &&
    Buffer.from(value, "base64url").toString("base64url") === value
  );
}

/** 设备 ID 和凭证与配对时显示的成员、站点绑定。 */
export type DeviceIdentity = {
  deviceId: string;
  origin: string;
  ownerId: string;
  ownerName: string;
  credential: string;
};

type Receipt = {
  scope: string;
  digest: string;
  outcome: DeviceOutcome;
};

function writePrivate(path: string, value: unknown): void {
  const fd = openSync(
    path,
    constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL | privateFlags,
    0o600,
  );
  try {
    writeFileSync(fd, JSON.stringify(value));
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

class UnlinkedStateFile extends Error {}

function readPrivate(path: string): unknown {
  const fd = openSync(path, constants.O_RDONLY | constants.O_NONBLOCK | privateFlags);
  try {
    const stat = fstatSync(fd);
    if (stat.nlink === 0) throw new UnlinkedStateFile("设备状态文件已删除。");
    if (
      !stat.isFile() ||
      stat.nlink !== 1 ||
      stat.uid !== process.getuid?.() ||
      (stat.mode & 0o077) !== 0 ||
      stat.size > 8192
    ) {
      throw new Error("设备状态文件不安全。");
    }
    return JSON.parse(readFileSync(fd, "utf8")) as unknown;
  } finally {
    closeSync(fd);
  }
}

function syncDirectory(directory: string): void {
  const fd = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | privateFlags);
  try {
    fsyncSync(fd);
  } finally {
    closeSync(fd);
  }
}

function replacePrivate(path: string, value: unknown): void {
  const temp = path + "." + randomUUID();
  writePrivate(temp, value);
  try {
    renameSync(temp, path);
  } finally {
    if (existsSync(temp)) unlinkSync(temp);
  }
  syncDirectory(dirname(path));
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function createMarker(path: string): void {
  try {
    writePrivate(path, true);
    syncDirectory(dirname(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
  }
}

function hasMarker(path: string): boolean {
  try {
    lstatSync(path);
    return true;
  } catch (error) {
    if (missing(error)) return false;
    throw error;
  }
}

/** 新建目录时不递归创建父目录，避免将身份初始化到意外的位置。 */
export function makeDeviceStateDirectory(path: string): void {
  try {
    mkdirSync(path, { mode: 0o700 });
    syncDirectory(dirname(path));
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const stat = lstatSync(path);
    if (!stat.isDirectory() || stat.uid !== process.getuid?.() || (stat.mode & 0o077) !== 0)
      throw error;
  }
}

/** 使用经调用方检查的独占目录。收据保留安全的操作摘要及结果类别。 */
export function deviceState(home: string) {
  const anchor = lstatSync(home, { bigint: true });
  function file(name: string): string {
    const current = lstatSync(home, { bigint: true });
    if (
      !current.isDirectory() ||
      current.dev !== anchor.dev ||
      current.ino !== anchor.ino ||
      current.uid !== anchor.uid ||
      current.birthtimeNs !== anchor.birthtimeNs ||
      (current.mode & 0o077n) !== 0n
    ) {
      throw new Error("设备身份目录已更换。");
    }
    return join(home, name);
  }
  const identityFile = () => file("identity.json");
  const revokedPath = (deviceId: string) => file("revoked-" + deviceId);
  const cancelledPath = (deviceId: string, operationId: string) =>
    file("cancelled-" + deviceId + "-" + operationId);
  const receiptPath = (deviceId: string, operationId: string) =>
    file("receipt-" + deviceId + "-" + operationId);

  return {
    load(): DeviceIdentity | undefined {
      let raw: unknown;
      try {
        raw = readPrivate(identityFile());
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
      const item = raw as Partial<DeviceIdentity> | null;
      if (
        !item ||
        typeof item.deviceId !== "string" ||
        !uuidPattern.test(item.deviceId) ||
        typeof item.origin !== "string" ||
        typeof item.ownerName !== "string" ||
        typeof item.ownerId !== "string" ||
        !validDeviceSecret(item.credential)
      ) {
        throw new Error("设备身份文件不可用。");
      }
      return {
        deviceId: item.deviceId,
        origin: item.origin,
        ownerName: item.ownerName,
        ownerId: item.ownerId,
        credential: item.credential,
      };
    },
    save(identity: DeviceIdentity): void {
      writePrivate(identityFile(), identity);
      syncDirectory(home);
    },
    markRevoked(deviceId: string): void {
      createMarker(revokedPath(deviceId));
    },
    isRevoked(deviceId: string): boolean {
      return hasMarker(revokedPath(deviceId));
    },
    markCancelled(deviceId: string, operationId: string): void {
      createMarker(cancelledPath(deviceId, operationId));
    },
    isCancelled(deviceId: string, operationId: string): boolean {
      return hasMarker(cancelledPath(deviceId, operationId));
    },
    forget(deviceId: string): void {
      try {
        if (this.load()?.deviceId !== deviceId) return;
        unlinkSync(identityFile());
        syncDirectory(home);
      } catch (error) {
        // 常驻进程和 --revoke 可能同时收到确认，另一个进程可以在打开和检查之间删掉凭证。
        if (!missing(error) && !(error instanceof UnlinkedStateFile)) throw error;
      }
    },
    receipt(deviceId: string, operationId: string): Receipt | undefined {
      let raw: unknown;
      try {
        raw = readPrivate(receiptPath(deviceId, operationId));
      } catch (error) {
        if (missing(error)) return undefined;
        throw error;
      }
      const receipt = raw as Partial<Receipt> | null;
      const outcome = deviceOutcomeSchema.safeParse(receipt?.outcome);
      if (
        typeof receipt?.scope !== "string" ||
        !digestPattern.test(receipt.scope) ||
        typeof receipt.digest !== "string" ||
        !digestPattern.test(receipt.digest) ||
        !outcome.success
      ) {
        throw new Error("设备操作记录不可用。");
      }
      return { scope: receipt.scope, digest: receipt.digest, outcome: outcome.data };
    },
    claim(deviceId: string, operationId: string, scope: string, digest: string): void {
      writePrivate(receiptPath(deviceId, operationId), {
        scope,
        digest,
        outcome: { kind: "unknown" },
      });
      syncDirectory(home);
    },
    complete(deviceId: string, operationId: string, receipt: Receipt): void {
      replacePrivate(receiptPath(deviceId, operationId), receipt);
    },
  };
}
