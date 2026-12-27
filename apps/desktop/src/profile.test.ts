/** 在独立的用户数据目录内验证配置替换、恢复和清除，测试不碰真实浏览器分区。 */
import assert from "node:assert/strict";
import {
  chmod,
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  stat,
  symlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { newProfile, readProfile, removeProfile, writeProfile } from "./profile.ts";

const origin = "https://bot.example.com";

async function setup(t: TestContext) {
  const base = await mkdtemp(join(tmpdir(), "minibot-team-"));
  t.after(() => rm(base, { recursive: true, force: true }));
  const directory = join(base, "应用 数据");
  return { directory, path: join(directory, "team.json") };
}

test("新安装没有配置，再次打开原团队复用同一分区，移除后重新添加分配新分区", async (t) => {
  const { directory, path } = await setup(t);
  assert.equal(await readProfile(directory), undefined);
  const profile = newProfile("https://Bot.Example.com:443/");
  assert.equal(profile.origin, origin);
  await writeProfile(directory, profile);
  assert.deepEqual(await readProfile(directory), profile);
  assert.deepEqual(JSON.parse(await readFile(path, "utf8")), { id: profile.id, origin });
  assert.equal((await stat(path)).mode & 0o777, 0o600);
  const existing = join(directory, "保留");
  await writeFile(existing, "其他数据");
  await removeProfile(directory);
  await removeProfile(directory);
  assert.equal(await readProfile(directory), undefined);
  assert.equal(await readFile(existing, "utf8"), "其他数据");
  assert.notEqual(newProfile(origin).id, profile.id);
});

test("不使用损坏的地址、分区名或额外字段，重新连接可安全替换", async (t) => {
  const { directory, path } = await setup(t);
  const profile = newProfile(origin);
  await mkdir(directory);
  for (const value of [
    "{",
    "[]",
    " ".repeat(4097),
    JSON.stringify({ ...profile, origin: "http://wrong.test" }),
    JSON.stringify({ ...profile, origin: origin + "/path" }),
    JSON.stringify({ ...profile, origin: origin + "/" }),
    JSON.stringify({ ...profile, id: "../other" }),
    JSON.stringify({ ...profile, token: "secret" }),
  ]) {
    await writeFile(path, value);
    await assert.rejects(readProfile(directory), {
      message: "无法读取已保存的团队，请重新填写团队地址。",
    });
  }
  await writeProfile(directory, profile);
  assert.deepEqual(await readProfile(directory), profile);
  assert.throws(() => newProfile("https://user:secret@host"), /根地址/);
  await assert.rejects(writeProfile(directory, { ...profile, id: "bad" }), /保存/);
  assert.deepEqual(await readProfile(directory), profile);
});

test(
  "别的用户可改写的配置文件和符号链接不能成为团队登录目标",
  { skip: process.platform === "win32" },
  async (t) => {
    const { directory, path } = await setup(t);
    const profile = newProfile(origin);
    await writeProfile(directory, profile);
    await chmod(path, 0o666);
    await assert.rejects(readProfile(directory), /读取/);
    await removeProfile(directory);
    const linked = join(directory, "other.json");
    await writeFile(linked, JSON.stringify(profile), { mode: 0o600 });
    await symlink(linked, path);
    await assert.rejects(readProfile(directory), /读取/);
    const replacement = newProfile("https://second.test");
    await writeProfile(directory, replacement);
    assert.deepEqual(await readProfile(directory), replacement);
    assert.equal(await readFile(linked, "utf8"), JSON.stringify(profile));
  },
);

test("替换失败时清理临时文件，不会删除同名目录", async (t) => {
  const { directory, path } = await setup(t);
  await mkdir(path, { recursive: true });
  await assert.rejects(writeProfile(directory, newProfile(origin)), /保存/);
  await assert.rejects(removeProfile(directory), /移除/);
  assert.deepEqual(await readdir(directory), ["team.json"]);
});
