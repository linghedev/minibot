/** 从发布命令入口核对组件管理可以离线使用，不启动任务、不生成工作环境或设备身份。 */
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";

const cli = fileURLToPath(new URL("./cli.ts", import.meta.url));

test("不提供站点、密钥和引擎仍能查看组件状态，不触发安装", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "minibot-components-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const run = (...commands: string[]) =>
    promisify(execFile)(process.execPath, [cli, "runner", "components", ...commands], {
      cwd: home,
      env: {
        HOME: home,
        MINIBOT_HOME: home,
        MINIBOT_DEVICE_HOME: join(home, "device"),
        PATH: "/usr/bin:/bin",
      },
      timeout: 15000,
    });
  const help = await run("--help");
  for (const op of ["install", "enable", "disable", "remove", "status", "doctor", "permissions"])
    assert.ok(help.stdout.includes(op), op);
  const state = await run("status");
  for (const output of [help.stdout, state.stdout])
    assert.match(
      output,
      /device --server URL --root \/专用绝对目录 --allow computer --computer-app/,
    );
  for (const name of ["office", "office-render", "browser", "computer"])
    assert.ok(state.stdout.includes(name), name);
  await assert.rejects(run("install", "computer", "--archive", "private-relative.zip"), {
    code: 1,
    stderr: /^computer 只接受 --archive，参数必须是绝对路径。\n$/,
  });
  await assert.rejects(run("permissions", "computer", "--approve"), {
    code: 1,
    stderr: /^请用 components permissions computer 请求本机权限。\n$/,
  });
  for (const action of ["doctor", "permissions", "enable"]) {
    await assert.rejects(run(action, "computer"), (error) => {
      const result = error as { code: number; stdout: string; stderr: string };
      assert.equal(result.code, 1);
      assert.match(result.stdout + result.stderr, /请先安装并启用 computer|computer 需要 macOS 14/);
      return true;
    });
  }
  assert.deepEqual(await readdir(home), []);
});

test("自检严格识别目标，不读取其他组件的配置或显示外部路径", async (t) => {
  const home = await mkdtemp(join(tmpdir(), "minibot-doctor-"));
  t.after(() => rm(home, { recursive: true, force: true }));
  const secret = join(home, "private-value");
  const doctor = (args: string[], env: NodeJS.ProcessEnv = {}) =>
    promisify(execFile)(process.execPath, [cli, "runner", "components", "doctor", ...args], {
      cwd: home,
      env: { HOME: home, MINIBOT_HOME: home, PATH: "/usr/bin:/bin", ...env },
      timeout: 15000,
    });
  const usage = /components doctor office 或 components doctor computer/;
  for (const args of [[], ["wrong"], ["computer", "--approve"]])
    await assert.rejects(doctor(args), { code: 1, stderr: usage });
  await assert.rejects(doctor(["office"], { MINIBOT_BROWSER_PYTHON: secret }), {
    code: 1,
    stdout: /^请先安装并启用 office 或 office-render 组件。\n$/,
    stderr: "",
  });
  await assert.rejects(doctor(["office"], { MINIBOT_OFFICE_PYTHON: secret }), (error) => {
    const result = error as { code: number; stdout: string; stderr: string };
    assert.equal(result.code, 1);
    assert.match(result.stdout, /MINIBOT_OFFICE_PYTHON 指定的文件不可用/);
    assert.equal(result.stdout.includes(secret), false);
    assert.equal(result.stderr, "");
    return true;
  });
  assert.deepEqual(await readdir(home), []);
});
