import assert from "node:assert/strict";
import { mkdtemp, readFile, realpath, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { type ProcessOptions, runProcess } from "./process.ts";

function program(script: string, ...args: string[]): ProcessOptions {
  return {
    command: process.execPath,
    args: ["--input-type=module", "-e", script, "--", ...args],
    cwd: tmpdir(),
    env: {},
    timeoutMs: 5000,
  };
}

test("一次性进程接收原样参数、输入和显式环境，返回 UTF-8 标准输出", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "minibot-process-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const script = `
    import { readFileSync } from "node:fs";
    process.stderr.write("诊断不进输出");
    process.stdout.write(JSON.stringify({
      arg: process.argv[1],
      input: readFileSync(0, "utf8"),
      cwd: process.cwd(),
      setting: process.env.MINIBOT_RUNTIME_SETTING,
      inherited: process.env.MINIBOT_RUNTIME_PARENT,
      coverage: process.env.NODE_V8_COVERAGE,
    }));
  `;
  const arg = "$(printf unexpected); $HOME";
  const input = "首行\n下一行\n";
  const savedParent = process.env.MINIBOT_RUNTIME_PARENT;
  const savedCoverage = process.env.NODE_V8_COVERAGE;
  process.env.MINIBOT_RUNTIME_PARENT = "parent-only";
  process.env.NODE_V8_COVERAGE = join(home, "coverage");
  let output: string;
  try {
    output = await runProcess({
      ...program(script, arg),
      cwd: home,
      env: { MINIBOT_RUNTIME_SETTING: "本地配置" },
      input,
    });
  } finally {
    if (savedParent === undefined) delete process.env.MINIBOT_RUNTIME_PARENT;
    else process.env.MINIBOT_RUNTIME_PARENT = savedParent;
    if (savedCoverage === undefined) delete process.env.NODE_V8_COVERAGE;
    else process.env.NODE_V8_COVERAGE = savedCoverage;
  }
  assert.deepEqual(JSON.parse(output), {
    arg,
    input,
    cwd: await realpath(home),
    setting: "本地配置",
  });
});

test("拒绝相对路径，启动和非零退出错误不包含子进程内容", async () => {
  const options = program(`
    process.stdout.write("sensitive-stdout");
    process.stderr.write("sensitive-stderr");
    process.exitCode = 7;
  `);
  await assert.rejects(runProcess({ ...options, command: "node" }), {
    message: "本地程序必须使用绝对路径",
  });
  await assert.rejects(runProcess({ ...options, cwd: join(tmpdir(), "missing-cwd\u0000") }), {
    message: "无法启动本地进程",
  });
  await assert.rejects(runProcess({ ...options, command: join(process.execPath, "missing") }), {
    message: "无法启动本地进程",
  });
  await assert.rejects(runProcess(options), { message: "本地进程退出，状态码 7" });
});

test("标准输出和标准错误合计受字节限制", async () => {
  await assert.rejects(
    runProcess({
      ...program(`process.stdout.write("结果"); process.stderr.write("诊断");`),
      maxBytes: 10,
    }),
    { message: "本地进程输出超过字节上限" },
  );
});

test("处理超时、启动前取消和提前关闭的输入管道", async () => {
  const idle = program("setInterval(() => {}, 1000);");
  await assert.rejects(runProcess({ ...idle, timeoutMs: 100 }), { message: "本地进程执行超时" });
  await assert.rejects(runProcess({ ...idle, signal: AbortSignal.abort("secret") }), {
    message: "本地进程已取消",
  });
  await assert.rejects(
    runProcess({
      ...program(`import { closeSync } from "node:fs"; closeSync(0); setInterval(() => {}, 1000);`),
      input: "x".repeat(2 * 1024 * 1024),
    }),
    /无法写入本地进程|输入管道提前关闭/,
  );
});

test("取消进程时会结束仍持有管道的后代", { timeout: 15_000 }, async (t) => {
  const dir = await mkdtemp(join(tmpdir(), "minibot-process-tree-"));
  const controller = new AbortController();
  const ready = join(dir, "ready");
  // 由已经运行的后代报告自己的 PID，父进程派生成功时，后代还可能没开始执行。
  const descendant = `
    require("node:fs").writeFileSync(process.argv[1], String(process.pid));
    setTimeout(() => process.exit(1), 20_000);
  `;
  const execution = runProcess({
    command: "/bin/sh",
    args: ["-c", '"$1" -e "$2" "$3" & wait', "minibot-test", process.execPath, descendant, ready],
    cwd: dir,
    env: {},
    timeoutMs: 12_000,
    signal: controller.signal,
  });
  const stopped = assert.rejects(execution, { message: "本地进程已取消" });
  t.after(async () => {
    controller.abort();
    await execution.catch(() => {});
    await rm(dir, { recursive: true, force: true });
  });
  let pid: number;
  const deadline = Date.now() + 8000;
  for (;;) {
    try {
      pid = Number(await readFile(ready, "utf8"));
      if (pid > 1) break;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
    assert.ok(Date.now() < deadline, "测试进程应先派生后代");
    await delay(10);
  }
  assert.equal(process.kill(pid, 0), true);
  controller.abort(new Error("sensitive-cancel-reason"));
  await stopped;
  const cleanupDeadline = Date.now() + 3000;
  for (;;) {
    try {
      process.kill(pid, 0);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ESRCH") break;
      throw error;
    }
    assert.ok(Date.now() < cleanupDeadline, "取消后持有管道的后代仍在运行");
    await delay(20);
  }
});
