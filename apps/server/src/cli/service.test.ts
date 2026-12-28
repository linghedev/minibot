import assert from "node:assert/strict";
import { test } from "node:test";
import { serverServiceSpec } from "./service.ts";

test("server 的服务设置：抄环境变量，必须有 DATABASE_URL，等数据库先启动", () => {
  const command = [
    "/usr/bin/node",
    "/usr/lib/node_modules/@linghe28322/minibot/dist/cli.mjs",
    "server",
  ];
  const env = {
    DATABASE_URL: "postgres://db/minibot",
    PORT: "8080",
    MINIBOT_URL: "https://bot.example.com",
    MINIBOT_APPS_DOMAIN: "apps.example.com",
    MINIBOT_APPS_GATEWAY: "https://gateway.example.com",
    MINIBOT_APPS_TOKEN: "test-pairing-token",
    OPENCODE_API_KEY: "sk-1",
    MINIBOT_BROWSER_PYTHON: "/srv/browser/bin/python",
    MINIBOT_BROWSER_ORIGINS: "https://example.org",
    BROWSER_USE_API_KEY: "hidden",
    MINIBOT_WORKSPACE_KEY: "external-workspace",
  };
  const spec = serverServiceSpec(command, "deploy", env, []);
  assert.equal(spec.name, "minibot-server");
  assert.deepEqual(spec.exec, command);
  assert.deepEqual(spec.env, {
    DATABASE_URL: "postgres://db/minibot",
    PORT: "8080",
    MINIBOT_HOME: undefined,
    MINIBOT_JOIN_KEY: undefined,
    MINIBOT_BROWSER_PYTHON: "/srv/browser/bin/python",
    MINIBOT_BROWSER_ORIGINS: "https://example.org",
    MINIBOT_WORKSPACE_KEY: "external-workspace",
    // 不带过去的话，装成服务后设备配对命令和 webhook 链接会变成按请求推断的地址。
    MINIBOT_URL: "https://bot.example.com",
    MINIBOT_APPS_DOMAIN: "apps.example.com",
    MINIBOT_APPS_GATEWAY: "https://gateway.example.com",
    MINIBOT_APPS_TOKEN: "test-pairing-token",
    HOST: undefined,
  });
  assert.deepEqual(Object.keys(spec.required), ["DATABASE_URL"]);
  assert.deepEqual(spec.after, ["postgresql.service"]);
  assert.equal(spec.keepChildren, false);
});
