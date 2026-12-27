/** 用临时目录验证设备状态不因重启丢失，以及记录文件的访问约束。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, stat, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import type { DeviceRecord } from "./device-contract.ts";
import { readDevices, removeDevice, writeDevice } from "./device-store.ts";

function device(): DeviceRecord {
  return {
    profileId: randomUUID(),
    origin: "https://team.example",
    deviceId: randomUUID(),
    slotId: randomUUID(),
    ownerId: randomUUID(),
    ownerName: "小林",
    root: "/private/tmp/safe-root",
    settings: {
      name: "办公 Mac",
      capabilities: ["read", "browser"],
      browserSites: ["https://example.com"],
    },
    status: "pending",
  };
}

test("设备状态跨重启保存，旧团队待撤销记录独立保留", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "minibot-desktop-record-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const first = device();
  const pending = { ...first, status: "revoking" as const };
  const next = { ...device(), status: "paused" as const, policyVersion: "a".repeat(64) };
  assert.deepEqual(await readDevices(folder), []);
  await writeDevice(folder, first);
  assert.deepEqual(await readDevices(folder), [first]);
  await writeDevice(folder, pending);
  await writeDevice(folder, next);
  assert.deepEqual(new Set(await readDevices(folder)), new Set([pending, next]));
  const info = await stat(join(folder, "devices", next.slotId + ".json"));
  assert.equal(info.mode & 0o777, 0o600);
  await removeDevice(folder, pending);
  assert.deepEqual(await readDevices(folder), [next]);
});

test("不从系统链接、非私有文件或错位记录恢复设备", async (t) => {
  const folder = await mkdtemp(join(tmpdir(), "minibot-desktop-record-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const item = device();
  await writeDevice(folder, item);
  const path = join(folder, "devices", item.slotId + ".json");
  await chmod(path, 0o644);
  await assert.rejects(readDevices(folder), /权限不安全/);
  await rm(path);
  const other = join(folder, "external.json");
  await writeFile(other, JSON.stringify(item), { mode: 0o600 });
  await symlink(other, path);
  await assert.rejects(readDevices(folder), { code: "ELOOP" });
  await rm(path);
  await writeFile(path, JSON.stringify({ ...item, slotId: randomUUID() }), { mode: 0o600 });
  await assert.rejects(readDevices(folder), /标识无效/);
});
