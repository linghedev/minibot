import assert from "node:assert/strict";
import { test } from "node:test";
import { REJECTED_EXIT_CODE, runnerServiceSpec } from "./service.ts";

const base = {
  serverUrl: "https://bot.example.com",
  workspaceKey: "k1",
  user: "deploy",
  command: ["/usr/bin/node", "/usr/lib/node_modules/@linghe28322/minibot/dist/cli.mjs", "runner"],
  rerun: [],
};

test("可执行文件：拷到固定位置，从那里启动，密钥不在启动命令里", () => {
  const spec = runnerServiceSpec({ ...base, executable: "/home/deploy/minibot-runner" });
  assert.deepEqual(spec.exec, ["/usr/local/bin/minibot-runner", "--server", base.serverUrl]);
  assert.deepEqual(spec.binary, {
    from: "/home/deploy/minibot-runner",
    to: "/usr/local/bin/minibot-runner",
  });
  assert.equal(spec.env.MINIBOT_WORKSPACE_KEY, "k1");
  assert.ok(!spec.exec.includes("k1"));
  assert.equal(spec.keepChildren, false);
  assert.equal(spec.env.MINIBOT_JOIN_KEY, undefined);
  assert.deepEqual(spec.noRestartExitCodes, [REJECTED_EXIT_CODE]);
});

test("用 Node 运行：启动命令是 Node 加入口文件，不拷文件", () => {
  const spec = runnerServiceSpec({ ...base, name: "机房 1 号", home: "/data/minibot" });
  assert.deepEqual(spec.exec, [...base.command, "--server", base.serverUrl, "--name", "机房 1 号"]);
  assert.equal(spec.binary, undefined);
  assert.equal(spec.env.MINIBOT_HOME, "/data/minibot");
});

test("注册工作环境服务只写入明确的组件配置，路径和站点不进命令行", () => {
  const env = {
    MINIBOT_OFFICE_PYTHON: "/opt/Office tools/bin/python",
    MINIBOT_BROWSER_ORIGINS: "https://example.org",
    MINIBOT_BROWSER_ACTIONS: "0",
    DSH_CUA_CONSENT: "allow",
    PYTHONPATH: "/other",
    BROWSER_USE_API_KEY: "hidden",
  };
  const spec = runnerServiceSpec({ ...base, env });
  assert.deepEqual(spec.exec, [...base.command, "--server", base.serverUrl]);
  assert.deepEqual(spec.env, {
    MINIBOT_HOME: undefined,
    MINIBOT_WORKSPACE_KEY: base.workspaceKey,
    MINIBOT_OFFICE_PYTHON: env.MINIBOT_OFFICE_PYTHON,
    MINIBOT_BROWSER_ORIGINS: env.MINIBOT_BROWSER_ORIGINS,
    MINIBOT_BROWSER_ACTIONS: "0",
  });
});

test("重装工作环境服务时可沿用原机器凭证，不强制保留首次登记用的密钥", () => {
  const spec = runnerServiceSpec({ ...base, workspaceKey: undefined });
  assert.equal(spec.env.MINIBOT_WORKSPACE_KEY, undefined);
  assert.deepEqual(spec.required, {});
});
