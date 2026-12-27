/** 会话原文的生命周期、配额、并发写入和目录隔离。 */
import assert from "node:assert/strict";
import { mkdtemp, readdir, rm, symlink, utimes, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { RESULT_COUNT } from "@minibot/protocol";
import { removeExpiredResults, resultStore, resultId } from "./results.ts";

test("保存后重开、重复调用、跨会话和过期读取", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "minibot-results-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  const dir = join(root, "a");
  const store = resultStore(dir);
  const id = resultId("web", "j", "call", "a");
  assert.equal(resultId("web", "j", "call", "a"), id);
  assert.notEqual(resultId("web", "k", "call", "a"), id);
  await Promise.all([store.save(id, "网页"), resultStore(dir).save(id, "网页")]);
  assert.deepEqual(await readdir(dir), [id]);
  assert.equal(await resultStore(dir).load(id), "网页");
  assert.equal(await resultStore(join(root, "b")).load(id), undefined);
  assert.equal(await store.load("../a/" + id), undefined);
  await utimes(join(dir, id), 0, 0);
  assert.equal(await store.load(id), undefined);
  await store.save(resultId("local", "j", "c", "b"), "b");
  assert.equal((await readdir(dir)).includes(id), false);
  await Promise.all(
    Array.from({ length: RESULT_COUNT }, (_, i) =>
      store.save(resultId("local", "j", "c", String(i)), i),
    ),
  );
  assert.equal((await readdir(dir)).length, RESULT_COUNT);
});

test("清理旧会话只删过期的原文和临时文件，保留并发写入和其他文件，不跟随目录链接", async (t) => {
  const temp = await mkdtemp(join(tmpdir(), "minibot-sweep-"));
  t.after(() => rm(temp, { recursive: true, force: true }));
  const root = join(temp, "results");
  const old = join(root, "old");
  const active = join(root, "active");
  const outside = join(temp, "outside");
  const id = resultId("web", "once", "call", "旧结果");
  const fresh = resultId("local", "daily", "call", "新结果");
  for (const dir of [old, active, outside]) {
    await resultStore(dir).save(id, "旧结果");
    await utimes(join(dir, id), 0, 0);
  }
  const unfinished = join(old, ".7855b62e-a2eb-467a-bbb6-c89ffd4bd085");
  await writeFile(unfinished, "");
  await utimes(unfinished, 0, 0);
  await writeFile(join(active, "other"), "");
  await utimes(join(active, "other"), 0, 0);
  await symlink(outside, join(root, "link"), "dir");
  await Promise.all([removeExpiredResults(root), resultStore(active).save(fresh, "新结果")]);
  assert.deepEqual((await readdir(root)).toSorted(), ["active", "link"]);
  assert.deepEqual(await readdir(outside), [id]);
  assert.deepEqual((await readdir(active)).toSorted(), [fresh, "other"]);
  assert.equal(await resultStore(active).load(fresh), "新结果");
});
