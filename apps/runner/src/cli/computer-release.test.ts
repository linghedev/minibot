/** 确认两种打包方式共用的清单只接受同版本的 Mac 原生组件。 */
import assert from "node:assert/strict";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { pathToFileURL } from "node:url";
import pkg from "#package.json" with { type: "json" };
import { loadComputerRelease } from "./computer-release.ts";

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
