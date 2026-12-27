import assert from "node:assert/strict";
// 只有这个测试会启动并杀掉一个子进程，用来检查 SIGKILL 后的磁盘数据。
// oxlint-disable-next-line no-restricted-imports
import { spawn } from "node:child_process";
import { once } from "node:events";
import {
  appendFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  symlinkSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { after, test } from "node:test";
import { JOB_RECOVERY_TTL_MS, type Done, type EventMessage, type Job } from "@minibot/protocol";

const home = mkdtempSync(join(tmpdir(), "minibot-recovery-"));
process.env.MINIBOT_HOME = home;
process.env.PI_CODING_AGENT_DIR = join(home, "pi");
after(() => rmSync(home, { recursive: true, force: true }));

const { openRecovery } = await import("./recovery.ts");
const { createJobTable } = await import("./job-state.ts");
const { createJobs } = await import("./jobs.ts");
const { memoryPath, botDir } = await import("#machine/home.ts");

const url = "http://127.0.0.1:31999";
const machine = "machine-a";
const job: Job = {
  type: "job",
  jobId: "g1",
  sessionId: "s1",
  bot: { id: "b1", name: "Bot", prompt: "" },
  token: "不应写入磁盘的任务令牌",
  model: { provider: "faux", id: "m", contextWindow: 1000 },
  botMemory: "",
  teamMemory: "",
  skills: [],
  attachments: [],
  mcpTools: [],
  prompt: "用户请求",
};
const first: EventMessage = {
  type: "event",
  jobId: job.jobId,
  seq: 1,
  event: { kind: "delta", text: "第" },
};
const second: EventMessage = {
  type: "event",
  jobId: job.jobId,
  seq: 2,
  event: { kind: "text", text: "第二条" },
};
const done: Done = { type: "done", jobId: job.jobId, seq: 3, status: "succeeded", memory: "记住" };

test(
  "SIGKILL 后只补发未收到的事件，下一条沿用序号，截掉写到一半的末行",
  { timeout: 5000 },
  async (t) => {
    const testHome = join(home, "crash");
    const script = `
    const { openRecovery } = await import(process.argv[1]);
    const { appendFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const [job, first, second] = JSON.parse(process.argv[5]);
    const journal = openRecovery(process.argv[2], process.argv[3], process.argv[4]).create(job);
    journal.append(first);
    journal.append(second);
    appendFileSync(join(journal.dir, "..", "outbox.jsonl"), '{"type":"ev');
    process.stdout.write(journal.dir);
    setInterval(() => {}, 1000);
  `;
    const child = spawn(
      process.execPath,
      [
        "--input-type=module",
        "--eval",
        script,
        new URL("./recovery.ts", import.meta.url).href,
        testHome,
        url,
        machine,
        JSON.stringify([job, first, second]),
      ],
      {
        env: { ...process.env, MINIBOT_HOME: testHome, HOME: testHome },
        stdio: ["ignore", "pipe", "inherit"],
      },
    );
    const exited = once(child, "exit");
    t.after(async () => {
      if (child.exitCode === null && child.signalCode === null) child.kill("SIGKILL");
      await exited;
    });
    const durableDir = await Promise.race([
      once(child.stdout, "data").then(([chunk]) => String(chunk)),
      exited.then(() => assert.fail("写入恢复日志前子进程已退出")),
    ]);
    assert.equal(child.kill("SIGKILL"), true);
    assert.deepEqual(await exited, [null, "SIGKILL"]);

    const opened = openRecovery(testHome, url, machine);
    const saved = opened.pending.get(job.jobId);
    assert.ok(saved);
    assert.equal(saved.journal.dir, durableDir);
    assert.deepEqual(saved.messages, [first, second]);
    const log = join(dirname(durableDir), "outbox.jsonl");
    assert.equal(statSync(log).mode & 0o777, 0o600);
    assert.equal(statSync(durableDir).mode & 0o777, 0o700);
    assert.equal(readFileSync(log, "utf8").includes(job.token), false);

    const table = createJobTable();
    assert.deepEqual(table.add(job, saved, 1)?.outbox, [second]);
    assert.deepEqual(
      table.push(job.jobId, { type: "done", status: "succeeded", memory: "记住" }),
      done,
    );
    assert.deepEqual(openRecovery(testHome, url, machine).pending.get(job.jobId)?.messages, [
      first,
      second,
      done,
    ]);
  },
);

test("坏日志、过期日志和路径穿越不会恢复，别的机器和 server 各用自己的目录", () => {
  const testHome = join(home, "invalid");
  const recovery = openRecovery(testHome, url, machine);
  const bad = recovery.create(job);
  appendFileSync(join(dirname(bad.dir), "outbox.jsonl"), "破损\n");
  const stale = recovery.create({ ...job, jobId: "stale" });
  const path = join(dirname(stale.dir), "outbox.jsonl");
  const old = new Date(Date.now() - JOB_RECOVERY_TTL_MS - 1000);
  utimesSync(path, old, old);
  const kept = recovery.create({ ...job, jobId: "kept" });
  assert.throws(() => recovery.create({ ...job, jobId: "../穿越" }), /任务 id/);
  const target = join(testHome, "另一个目录");
  mkdirSync(target);
  symlinkSync(target, join(dirname(dirname(kept.dir)), "linked"));
  assert.equal(openRecovery(testHome, url, "machine-b").pending.size, 0);
  assert.equal(openRecovery(testHome, "http://127.0.0.1:32000", machine).pending.size, 0);
  assert.deepEqual([...openRecovery(testHome, url, machine).pending.keys()], ["kept"]);
  assert.equal(existsSync(bad.dir), false);
  assert.equal(existsSync(stale.dir), false);
  assert.equal(existsSync(target), true);
});

test("待重发的旧工具事件按工具类型清理后保留原序号", () => {
  const testHome = join(home, "old-outbox");
  const journal = openRecovery(testHome, url, machine).create(job);
  const secret = "用户私有窗口";
  journal.append(
    {
      ...first,
      event: { kind: "tool_start", id: "window", name: "computer", args: { window: secret } },
    },
    undefined,
  );
  journal.append(
    { ...second, event: { kind: "tool_end", id: "window", ok: true, output: secret } },
    undefined,
  );
  const saved = openRecovery(testHome, url, machine).pending.get(job.jobId);
  assert.deepEqual(saved?.messages, [
    { ...first, event: { kind: "tool_start", id: "window", name: "computer" } },
    { ...second, event: { kind: "tool_end", id: "window", ok: true, output: "" } },
  ]);
  assert.doesNotMatch(
    readFileSync(join(dirname(journal.dir), "outbox.jsonl"), "utf8"),
    new RegExp(secret),
  );
});

test("重投含 done 的任务只补发日志，拒绝的任务清理，迟到记忆确认前保留", async () => {
  const testHome = join(home, "welcome");
  const recovery = openRecovery(testHome, url, machine);
  const journal = recovery.create(job);
  journal.append(first, undefined);
  journal.append(second, undefined);
  journal.append(done, "");
  const lateJob = "late";
  const late = recovery.create({ ...job, jobId: lateJob });
  const lateDone = { ...done, jobId: lateJob, seq: 1 };
  late.append(lateDone, "");
  const refused = recovery.create({ ...job, jobId: "refused" });
  mkdirSync(botDir(job.bot.id), { recursive: true });
  writeFileSync(memoryPath(job.bot.id), "记住");
  const syncedPath = join(botDir(job.bot.id), ".memory-synced.md");
  writeFileSync(syncedPath, "");

  const sent: (EventMessage | Done)[] = [];
  const jobs = createJobs({
    recovery: openRecovery(testHome, url, machine),
    serverUrl: url,
    machineName: "机器",
    send: (msg) => void sent.push(msg),
    call: () => Promise.reject(new Error("不应调用工具")),
  });
  const offers = jobs.recovering();
  assert.equal(offers.length, 3);
  jobs.start(job);
  assert.deepEqual(sent, []);
  assert.deepEqual(jobs.running(), []);
  assert.deepEqual(
    jobs.welcome(
      {
        type: "welcome",
        acked: { [job.jobId]: 1 },
        recovery: { resume: [job.jobId], late: [lateJob] },
      },
      offers,
    ),
    [lateDone],
  );
  assert.equal(existsSync(refused.dir), false);
  assert.equal(existsSync(late.dir), true);
  assert.equal(readFileSync(syncedPath, "utf8"), "");
  jobs.start(job);
  jobs.start(job);
  assert.deepEqual(sent, [second, done]);
  await jobs.ack({ type: "ack", jobId: lateJob });
  assert.equal(readFileSync(syncedPath, "utf8"), "记住");
  assert.equal(existsSync(late.dir), false);
  await jobs.ack({ type: "ack", jobId: job.jobId });
  assert.equal(existsSync(journal.dir), false);
});

test("正常退出不再恢复未结束的任务，已落盘的 done 仍然等待确认", () => {
  const testHome = join(home, "shutdown");
  const recovery = openRecovery(testHome, url, machine);
  const journal = recovery.create(job);
  journal.append(first, undefined);
  const ended = recovery.create({ ...job, jobId: "ended" });
  ended.append({ ...done, jobId: "ended", seq: 1 }, undefined);
  const jobs = createJobs({
    recovery: openRecovery(testHome, url, machine),
    serverUrl: url,
    machineName: "机器",
    send: () => assert.fail("未连上 server"),
    call: () => Promise.reject(new Error("不应调用工具")),
  });
  jobs.stop();
  assert.equal(existsSync(journal.dir), false);
  assert.deepEqual(jobs.recovering(), [{ jobId: "ended", seq: 1, done: true }]);
});
