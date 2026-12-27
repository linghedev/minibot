/** 模拟两个设备进程同时确认解绑，在凭证打开后、读取前让另一方删除文件。 */
import assert from "node:assert/strict";
import { randomBytes, randomUUID } from "node:crypto";
import fs from "node:fs";
import { mkdtemp, realpath, rm } from "node:fs/promises";
import { syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { deviceState } from "./state.ts";

test(
  "并行解绑只容忍已删除的凭证，仍拒绝硬链接和权限异常",
  { skip: process.platform !== "darwin" },
  async (t) => {
    const home = await mkdtemp(join(await realpath(tmpdir()), "minibot-revoke-"));
    t.after(() => rm(home, { recursive: true, force: true }));
    const state = deviceState(home);
    const path = join(home, "identity.json");
    const identity = {
      deviceId: randomUUID(),
      origin: "https://example.org",
      ownerId: randomUUID(),
      ownerName: "小林",
      credential: randomBytes(32).toString("base64url"),
    };
    state.save(identity);
    const original = fs.fstatSync;
    const inspect = t.mock.method(fs, "fstatSync", (fd: number) => {
      fs.unlinkSync(path);
      return original(fd);
    });
    syncBuiltinESMExports();
    try {
      state.forget(identity.deviceId);
      assert.equal(inspect.mock.callCount(), 1);
    } finally {
      inspect.mock.restore();
      syncBuiltinESMExports();
    }
    assert.equal(state.load(), undefined);
    state.forget(identity.deviceId);
    state.save(identity);
    const link = join(home, "copy");
    fs.linkSync(path, link);
    assert.throws(() => state.forget(identity.deviceId), /设备状态文件不安全/);
    fs.unlinkSync(link);
    fs.chmodSync(path, 0o644);
    assert.throws(() => state.forget(identity.deviceId), /设备状态文件不安全/);
    fs.chmodSync(path, 0o600);
    state.forget(randomUUID());
    assert.deepEqual(state.load(), identity);
  },
);
