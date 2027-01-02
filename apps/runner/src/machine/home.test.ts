import assert from "node:assert/strict";
import { linkSync, mkdtempSync, statSync, writeFileSync, unlinkSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// 数据目录在 `home.ts` 加载时定下来，所以先设环境变量再加载它。
const dir = mkdtempSync(join(tmpdir(), "minibot-home-"));
process.env.MINIBOT_HOME = dir;
const { loadMachine, machineFile, saveMachine } = await import("./home.ts");

test("没有 machine.json 时每次给一个新的机器 id、没有凭证，不写文件", async () => {
  const first = await loadMachine("https://one.example");
  const second = await loadMachine("https://one.example");
  assert.equal(first.credential, undefined);
  assert.notEqual(first.id, second.id);
  assert.throws(() => statSync(machineFile));
});

test("存下的机器凭证只有自己能读写（600），之后读回同一个 id 和凭证", async () => {
  await saveMachine("m-1", "secret", "https://one.example");
  assert.equal(statSync(machineFile).mode & 0o777, 0o600);
  assert.deepEqual(await loadMachine("https://one.example"), { id: "m-1", credential: "secret" });
});

test("权限被放宽过的凭证文件，读的时候改回 600", async () => {
  writeFileSync(
    machineFile,
    JSON.stringify({ id: "m-2", credential: "c", server: "https://one.example" }),
    { mode: 0o644 },
  );
  assert.deepEqual(await loadMachine("https://one.example"), {
    id: "m-2",
    credential: "c",
  });
  assert.equal(statSync(machineFile).mode & 0o777, 0o600);
});

test("不向其他站点或主机角色交出凭证，损坏或链接文件不会被当成新身份", async () => {
  const site = "https://one.example";
  await saveMachine("m-3", "secret", site);
  await assert.rejects(loadMachine("https://two.example"), /其他站点/);
  await assert.rejects(loadMachine("host"), /其他站点/);
  const backup = join(dir, "backup");
  linkSync(machineFile, backup);
  await assert.rejects(loadMachine(site), /不安全/);
  unlinkSync(machineFile);
  symlinkSync(backup, machineFile);
  await assert.rejects(loadMachine(site));
  unlinkSync(machineFile);
  writeFileSync(machineFile, JSON.stringify({ id: "m-3" }));
  await assert.rejects(loadMachine(site), /损坏/);
  writeFileSync(machineFile, JSON.stringify({ id: "m-3", credential: "c" }));
  await assert.rejects(loadMachine(site), /损坏/);
  writeFileSync(machineFile, "{坏了");
  await assert.rejects(loadMachine(site));
});
