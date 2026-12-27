/** 持久记录用于暂停、重连及离线撤销。原子替换槽位记录，身份凭证仍仅由设备进程保管。 */
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { lstat, mkdir, open, readdir, rename, rm } from "node:fs/promises";
import { join } from "node:path";
import { deviceRecordSchema, type DeviceRecord } from "./device-contract.ts";

const slotFile = /^[a-f0-9-]{36}\.json$/;

async function privateDirectory(directory: string) {
  const root = join(directory, "devices");
  await mkdir(root, { mode: 0o700, recursive: true });
  const info = await lstat(root);
  if (!info.isDirectory() || info.uid !== process.getuid?.() || info.mode & 0o077)
    throw new Error("本机设备记录目录权限不安全。");
  return root;
}

/** 枚举保存的本机槽位。遇到不可用的记录时不启动该设备。 */
export async function readDevices(directory: string): Promise<DeviceRecord[]> {
  const root = await privateDirectory(directory);
  const records: DeviceRecord[] = [];
  for (const name of await readdir(root)) {
    if (!slotFile.test(name)) continue;
    const file = await open(
      join(root, name),
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK,
    );
    try {
      const info = await file.stat();
      if (
        !info.isFile() ||
        info.size > 16_384 ||
        info.nlink !== 1 ||
        info.uid !== process.getuid?.() ||
        info.mode & 0o077
      )
        throw new Error("本机设备记录权限不安全。");
      const device = deviceRecordSchema.parse(JSON.parse(await file.readFile("utf8")));
      if (
        records.some(
          (item) => item.profileId === device.profileId || item.deviceId === device.deviceId,
        ) ||
        name !== device.slotId + ".json"
      )
        throw new Error("本机设备记录标识无效。");
      records.push(device);
    } finally {
      await file.close();
    }
  }
  return records;
}

/** 保存后同步目录，使暂停或撤销在意外退出后仍然生效。 */
export async function writeDevice(directory: string, record: DeviceRecord): Promise<void> {
  const root = await privateDirectory(directory);
  const path = join(root, deviceRecordSchema.parse(record).slotId + ".json");
  const temp = join(root, randomUUID() + ".tmp");
  const out = await open(temp, "wx", 0o600);
  try {
    try {
      await out.writeFile(JSON.stringify(record));
      await out.sync();
    } finally {
      await out.close();
    }
    await rename(temp, path);
    await sync(root);
  } finally {
    await rm(temp, { force: true });
  }
}

async function sync(path: string) {
  const dir = await open(path, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try {
    await dir.sync();
  } finally {
    await dir.close();
  }
}

/** 只在服务器确认解绑后移除本地管理记录。 */
export async function removeDevice(directory: string, record: DeviceRecord): Promise<void> {
  const root = await privateDirectory(directory);
  await rm(join(root, deviceRecordSchema.parse(record).slotId + ".json"), { force: true });
  await sync(root);
}
