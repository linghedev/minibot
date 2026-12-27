import assert from "node:assert/strict";
import { mkdtempSync } from "node:fs";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";

// home.ts 在加载时读取 MINIBOT_HOME，必须在导入前设置。
process.env.MINIBOT_HOME = mkdtempSync(join(tmpdir(), "minibot-memory-"));
const { memoryPath } = await import("./home.ts");
const { confirmMemory, prepareMemory, readMemory, UNSYNCED_HEADING } = await import("./memory.ts");

const local = (botId: string) => readFile(memoryPath(botId), "utf8");

test("第一次：写下下发的记忆；读不到文件时是空字符串", async () => {
  assert.equal(await readMemory("none"), "");
  const got = await prepareMemory("b1", "- 周五不发版", false);
  assert.deepEqual(got, { text: "- 周五不发版", synced: "- 周五不发版" });
  assert.equal(await local("b1"), "- 周五不发版");
});

test("报回被确认后，server 上的新版本覆盖本地", async () => {
  const { synced } = await prepareMemory("b2", "v1", false);
  await writeFile(memoryPath("b2"), "v2");
  await confirmMemory("b2", synced, "v2");
  // 换到别的机器又改成 v3，换回来：本地的 v2 已经同步过，直接用 v3。
  assert.deepEqual(await prepareMemory("b2", "v3", false), { text: "v3", synced: "v3" });
  assert.equal(await local("b2"), "v3");
});

test("上次任务改了记忆但没报回去（runner 被结束、server 重启）：保留本地的，这次任务会报回", async () => {
  await prepareMemory("b3", "v1", false);
  await writeFile(memoryPath("b3"), "v1 加上没报回的一行");
  const got = await prepareMemory("b3", "v1", false);
  assert.equal(got.text, "v1 加上没报回的一行");
  assert.equal(await local("b3"), "v1 加上没报回的一行");
});

test("本地没报回的修改和 server 上别处的修改都有：两份都留着，接在下发的后面", async () => {
  await prepareMemory("b4", "v1", false);
  await writeFile(memoryPath("b4"), "本地改的");
  const got = await prepareMemory("b4", "别处改的", false);
  assert.equal(got.text, `别处改的\n\n${UNSYNCED_HEADING}\n\n本地改的`);
  assert.equal(await local("b4"), got.text);
  // 合起来的这份报回并被确认后，之后就是普通的同步。
  await confirmMemory("b4", got.synced, got.text);
  assert.equal((await prepareMemory("b4", got.text, false)).text, got.text);
});

test("同一个 Bot 在这台机器上还有别的任务在执行：不覆盖本地的", async () => {
  await prepareMemory("b5", "v1", false);
  await writeFile(memoryPath("b5"), "正在执行的任务刚改的");
  const got = await prepareMemory("b5", "v1", true);
  assert.equal(got.text, "正在执行的任务刚改的");
  assert.equal(await local("b5"), "正在执行的任务刚改的");
});

test("确认报回时「已同步」已经被后来的任务换过：不动它", async () => {
  const first = await prepareMemory("b6", "v1", false);
  await writeFile(memoryPath("b6"), "v2");
  // 第一个任务的 ack 到之前，server 下发了更新的 v3 并开始了新任务（这时本地是 v2、已同步是 v1，算冲突，合并）。
  const second = await prepareMemory("b6", "v3", false);
  await confirmMemory("b6", first.synced, "v2");
  await writeFile(memoryPath("b6"), second.text);
  // 已同步仍是 v3：本地和下发的相同，直接用下发的。
  assert.equal((await prepareMemory("b6", second.text, false)).text, second.text);
  assert.equal((await prepareMemory("b6", "v4", false)).text.startsWith("v4"), true);
});

test("记忆文件无法读取时保留错误，不能向 server 报回空记忆", async () => {
  await mkdir(memoryPath("unreadable"), { recursive: true });
  await assert.rejects(readMemory("unreadable"), { code: "EISDIR" });
  await assert.rejects(prepareMemory("unreadable", "", false), { code: "EISDIR" });
});
