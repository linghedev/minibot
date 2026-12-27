/** 引导分支和回调地址的隔离。 */
import { test } from "node:test";
import assert from "node:assert/strict";
import { imPlatforms, type ImApp } from "@minibot/protocol/api";
import {
  callbackAddress,
  supportsGroups,
  setupStage,
  platformGroups,
} from "./im-settings.logic.ts";

test("绑定、平台连接和实际收件不能跳过", () => {
  const app: ImApp = {
    id: "a",
    name: "测试",
    botId: "b",
    platform: "telegram",
    state: "ready",
    bound: false,
    places: [],
  };
  assert.equal(setupStage(undefined), "configure");
  assert.equal(setupStage({ ...app, state: "error" }), "connect");
  assert.equal(setupStage(app), "bind");
  assert.equal(setupStage({ ...app, bound: true }), "test");
  assert.equal(setupStage({ ...app, bound: true, lastReceived: 1 }), "complete");
  assert.equal(setupStage({ ...app, platform: "ntfy" }), "events");
  assert.equal(setupStage({ ...app, platform: "homeassistant", lastReceived: 1 }), "complete");
});
test("只有接收回调的平台显示当前 Bot 的专用地址", () => {
  const base = "https://team.example.com";
  assert.deepEqual(
    imPlatforms.filter((key) => callbackAddress(base, "a-b", key)),
    ["wecom_callback", "line", "whatsapp_cloud", "sms", "a2a"],
  );
  assert.equal(callbackAddress(base + "/", "a-b", "line"), base + "/im-hook/a-b/line");
  assert.equal(callbackAddress(base, "../other", "sms"), "");
  assert.equal(supportsGroups("weixin"), false);
  assert.equal(supportsGroups("wecom"), true);
});
const keys = (word: string) => [...platformGroups(word).values()].flat();
test("目录覆盖所有平台，支持按接入方式和别名搜索", () => {
  assert.deepEqual(keys("").toSorted(), imPlatforms.toSorted());
  assert.deepEqual(keys("  LARK "), ["feishu"]);
  assert.deepEqual(keys("扫码"), ["feishu", "weixin", "dingtalk", "wecom"]);
  assert.deepEqual(keys("凭证"), ["telegram", "slack", "discord", "qqbot"]);
  assert.deepEqual(keys("企微"), ["wecom", "wecom_callback"]);
  assert.deepEqual(keys("twilio"), ["sms"]);
  assert.deepEqual(keys("未知"), []);
});
