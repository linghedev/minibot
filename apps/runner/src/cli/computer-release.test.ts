/** 确认发布清单只接受同版本的 Mac 原生组件，桌面开发构建只收录与清单完全匹配的归档。 */
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { mkdtemp, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pkg from "#package.json" with { type: "json" };
import {
  desktopComputerArchive,
  desktopComputerBytes,
  desktopComputerZip,
  loadComputerRelease,
  type ComputerRelease,
} from "./computer-release.ts";

test("缺失清单允许基础构建，错误的版本、平台、摘要和签名身份会阻止打包", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "minibot-release-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const source = pathToFileURL(join(dir, "computer-release.json"));
  const load = () => loadComputerRelease(source);
  assert.equal(load(), null);
  const release = {
    version: pkg.version,
    repository: "example/minibot",
    platform: "darwin",
    arch: "arm64",
    sha256: "a".repeat(64),
    executableSha256: "b".repeat(64),
    teamId: null,
  };
  for (const teamId of [null, "AB12345678"]) {
    const expected = { ...release, teamId };
    await writeFile(source, JSON.stringify({ ...expected, url: "https://example.org" }));
    assert.deepEqual(load(), expected);
  }
  for (const bad of [
    { version: "0.0.0-other" },
    { repository: "owner/.." },
    { repository: "example/other/releases" },
    { repository: "https://example.org/minibot" },
    { repository: "owner/minibot?secret" },
    { platform: "linux" },
    { arch: "x64" },
    { sha256: "g".repeat(64) },
    { executableSha256: "a" },
    { teamId: "abc" },
  ]) {
    await writeFile(source, JSON.stringify({ ...release, ...bad }));
    assert.throws(load, /清单无效/);
  }
  await writeFile(source, "{");
  assert.throws(load, /无法读取/);
});

test("桌面开发包只接受匹配的普通文件，正式包只用有签名团队的清单，缺少清单不尝试其他来源", async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "minibot-desktop-computer-"));
  t.after(() => rm(dir, { recursive: true, force: true }));
  const archive = pathToFileURL(join(dir, desktopComputerZip));
  const data = Buffer.from("开发组件");
  const development: ComputerRelease = {
    version: pkg.version,
    repository: "example/minibot",
    platform: "darwin",
    arch: "arm64",
    sha256: createHash("sha256").update(data).digest("hex"),
    executableSha256: "b".repeat(64),
    teamId: null,
  };
  const official = { ...development, teamId: "AB12345678" };
  assert.throws(desktopComputerArchive, /桌面包缺少 computer 组件清单/);
  assert.equal(desktopComputerBytes(null, false, archive), undefined);
  assert.equal(desktopComputerBytes(null, true, archive), undefined);
  assert.throws(() => desktopComputerBytes(development, false, archive), /缺少可用/);
  assert.equal(desktopComputerBytes(official, true, archive), undefined);
  await writeFile(archive, data);
  assert.deepEqual(desktopComputerBytes(development, false, archive), data);
  assert.throws(() => desktopComputerBytes(development, true, archive), /Team ID/);
  assert.equal(desktopComputerBytes(official, false, archive), undefined);
  assert.equal(desktopComputerBytes(official, true, archive), undefined);
  const link = pathToFileURL(join(dir, "另一份.zip"));
  await symlink(archive, link);
  assert.throws(() => desktopComputerBytes(development, false, link), /缺少可用/);
  await writeFile(archive, "不匹配的版本");
  assert.throws(() => desktopComputerBytes(development, false, archive), /SHA256/);
});
