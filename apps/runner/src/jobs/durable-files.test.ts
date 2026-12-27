import assert from "node:assert/strict";
import { appendFile, mkdtemp, readFile, rename, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test, type TestContext } from "node:test";
import { checkpointFiles } from "./durable-files.ts";

const token = "原任务令牌";
const job = "job-a";
const mainRow = JSON.stringify({ intent: "不能公开的调用意图" }) + "\n";
const sideRow = JSON.stringify({ screenshot: "私密截图编码", input: "私密参数" }) + "\n";

async function directory(t: TestContext) {
  const root = await mkdtemp(join(tmpdir(), "minibot-checkpoint-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}

test("主记录和 sidecar 都迁移为加密文件，原令牌仍可恢复完整记录", async (t) => {
  const root = await directory(t);
  const legacyMain = join(root, "main.jsonl");
  const legacySidecar = join(root, "task-7.jsonl");
  await writeFile(legacyMain, mainRow + '{"未写完"');
  await writeFile(legacySidecar, sideRow);
  await writeFile(join(root, "doc-3.jsonl.reclaim"), sideRow);
  const migrated = await checkpointFiles(root, token, job, true);
  for (const old of [legacyMain, legacySidecar, join(root, "doc-3.jsonl.reclaim")])
    await assert.rejects(readFile(old), { code: "ENOENT" });
  const files = await checkpointFiles(root, token, job, true);
  const main = join(files.directory, "main.jsonl");
  const sidecar = join(files.directory, "task-7.jsonl");
  assert.equal(migrated.directory, files.directory);
  assert.equal(Buffer.from(await files.read(main)).toString(), mainRow);
  assert.equal(Buffer.from(await files.read(sidecar)).toString(), sideRow);
  for (const path of [main, sidecar])
    assert.doesNotMatch(await readFile(path, "utf8"), /私密|不能公开|原任务令牌/);
  await assert.rejects(checkpointFiles(root, "另一令牌", job, true), /无法验证任务检查点/);
  await assert.rejects(checkpointFiles(root, token, "job-b", true), /无法验证任务检查点/);
});

test("恢复可以换名回收 sidecar、截断非确认记录和不完整末行", async (t) => {
  const root = await directory(t);
  const files = await checkpointFiles(root, token, job, false);
  const main = join(files.directory, "main.jsonl");
  const sidecar = join(files.directory, "doc-3.jsonl");
  const reclaim = sidecar + ".reclaim";
  await files.append(main, mainRow);
  await files.write(reclaim, sideRow + mainRow);
  assert.doesNotMatch(await readFile(reclaim, "utf8"), /私密|不能公开/);
  await rename(reclaim, sidecar);
  const complete = await readFile(sidecar);
  await appendFile(sidecar, "cmVjb3Jk");
  assert.equal(Buffer.from(await files.read(sidecar)).toString(), sideRow + mainRow);
  assert.deepEqual(await readFile(sidecar), complete);
  await files.truncate(sidecar, Buffer.byteLength(sideRow));
  await files.append(sidecar, sideRow);
  assert.equal(Buffer.from(await files.read(sidecar)).toString(), sideRow + sideRow);
});

test("完整行被修改、换位、从 sidecar 移植或替换为明文时拒绝恢复", async (t) => {
  const root = await directory(t);
  const files = await checkpointFiles(root, token, job, false);
  const main = join(files.directory, "main.jsonl");
  const sidecar = join(files.directory, "task-7.jsonl");
  await files.append(main, mainRow + sideRow);
  await files.write(sidecar, mainRow + sideRow);
  const encrypted = await readFile(main, "utf8");
  const [first, second] = encrypted.trim().split("\n") as [string, string];
  const altered = (first[0] === "A" ? "B" : "A") + first.slice(1);
  for (const content of [
    altered + "\n" + second + "\n",
    second + "\n" + first + "\n",
    await readFile(sidecar, "utf8"),
    '{"fake":true}\n',
  ]) {
    await writeFile(main, content);
    await assert.rejects(files.read(main), { message: "无法验证任务检查点" });
  }
  await writeFile(main, first + "\n");
  await assert.rejects(checkpointFiles(root, token, job, true), { message: "无法验证任务检查点" });
  assert.doesNotMatch(encrypted, /私密|不能公开|原任务令牌/);
});
