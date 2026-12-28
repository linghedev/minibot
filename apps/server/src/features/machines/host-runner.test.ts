import assert from "node:assert/strict";
import { test } from "node:test";
import { hostRunnerEnv, hostRunnerExecArgv } from "./host-runner.ts";

test("主机 Runner 的 Node 参数：只继承源映射和数字堆上限", () => {
  assert.deepEqual(
    hostRunnerExecArgv([
      "--env-file-if-exists=.env",
      "--watch",
      "--env-file=.env.local",
      "--env-file",
      "/etc/minibot/server.env",
      "--watch-path=apps",
      "--enable-source-maps",
      "--env-file-if-exists",
      ".env",
      "--import=./server-only-marker.mjs",
      "--require",
      "./server-only-marker.cjs",
      "-r./server-only-marker.cjs",
      "--loader=./server-only-marker.mjs",
      "--inspect=0.0.0.0:12345",
      "--inspect-brk",
      "--max-old-space-size=512",
    ]),
    ["--enable-source-maps", "--max-old-space-size=512"],
  );
  assert.deepEqual(hostRunnerExecArgv([]), []);
});

test("主机 Runner 不继承模型密钥、代理和预加载脚本", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/home/minibot",
    LANG: "zh_CN.UTF-8",
    MINIBOT_HOME: "/data/minibot",
    LC_ALL: "zh_CN.UTF-8",
    HTTPS_PROXY: "http://proxy:8080",
    MINIBOT_WORKSPACE_KEY: "workspace-secret",
    MINIBOT_APPS_TOKEN: "test-pairing-token",
    MINIBOT_APPS_GATEWAY: "https://gateway.example.com",
    MINIBOT_JOIN_KEY: "team-join-marker",
    NODE_OPTIONS: "--import=./server-only-marker.mjs",
    NODE_EXTRA_CA_CERTS: "/server-only/ca.pem",
    LD_PRELOAD: "/server-only/marker.so",
    DYLD_INSERT_LIBRARIES: "/server-only/marker.dylib",
    LC_SECRET_MARKER: "not-a-locale",
    DATABASE_URL: "postgres://minibot:secret@localhost/minibot",
    OPENCODE_API_KEY: "sk-1",
    ANTHROPIC_API_KEY: "sk-2",
  };
  const child = hostRunnerEnv(env, ["OPENCODE_API_KEY", "ANTHROPIC_API_KEY", "NOT_SET"]);
  assert.deepEqual(child, {
    PATH: "/usr/bin",
    HOME: "/home/minibot",
    LANG: "zh_CN.UTF-8",
    MINIBOT_HOME: "/data/minibot",
    LC_ALL: "zh_CN.UTF-8",
  });
  // 不改传进来的对象。
  assert.equal(env.DATABASE_URL, "postgres://minibot:secret@localhost/minibot");
});

test("主机可继承部署者的组件配置，重名的模型凭证和设备授权仍留在 Server", () => {
  const allowed = {
    MINIBOT_OFFICE_PYTHON: "/srv/office/bin/python",
    MINIBOT_DSOFFICE: "/srv/render/lib/cli.js",
    MINIBOT_CAPABILITY_NODE: "/usr/bin/node",
    MINIBOT_BROWSER_PYTHON: "/srv/browser/bin/python",
    MINIBOT_BROWSER_EXECUTABLE: "/usr/bin/chromium",
    MINIBOT_BROWSER_ORIGINS: "https://example.org",
    MINIBOT_BROWSER_ACTIONS: "0",
  };
  const input = {
    ...allowed,
    MINIBOT_BROWSER_SECRET: "hidden",
    MINIBOT_OFFICE_EXTRA: "hidden",
    MINIBOT_DEVICE_HOME: "/device",
    DSH_CUA_CONSENT: "allow",
    BROWSER_USE_API_KEY: "hidden",
    PYTHONPATH: "/foreign",
  };
  assert.deepEqual(hostRunnerEnv(input, []), allowed);
  assert.equal(hostRunnerEnv(input, ["minibot_browser_python"]).MINIBOT_BROWSER_PYTHON, undefined);
});
