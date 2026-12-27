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

test("主机 runner 的环境变量：只传运行目录和语言设置", () => {
  const env = {
    PATH: "/usr/bin",
    HOME: "/home/minibot",
    LANG: "zh_CN.UTF-8",
    MINIBOT_HOME: "/data/minibot",
    LC_ALL: "zh_CN.UTF-8",
    HTTPS_PROXY: "http://proxy:8080",
    MINIBOT_WORKSPACE_KEY: "workspace-secret",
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
