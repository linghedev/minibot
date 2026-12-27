/** 设备独有的站点、审批身份和动作约束。工作环境的浏览器站点配置不用于设备。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { test } from "node:test";
import { taskDeviceTargetsSchema, withinTaskDevices } from "#common/device-selection.ts";
import {
  browserSiteSchema,
  browserSitesSchema,
  deviceActionSchema,
  deviceOutcomeSchema,
  devicePolicySchema,
  deviceServerSchema,
} from "./device.ts";

const site = "https://orders.example.com";
const digest = "a".repeat(64);
const browser = { action: "browser", url: site + "/orders" };

test("设备白名单只接受完整的 HTTPS 公网站点，规范化后不能重复", () => {
  assert.equal(browserSiteSchema.parse("HTTPS://Orders.Example.com:443/"), site);
  assert.equal(browserSiteSchema.parse(site + ":8443"), site + ":8443");
  assert.equal(browserSitesSchema.safeParse([site, site + ":443/"]).success, false);
  assert.equal(browserSitesSchema.safeParse([]).success, false);
  assert.equal(
    browserSitesSchema.safeParse(
      Array.from({ length: 17 }, (_, index) => "https://m" + index + ".example.com"),
    ).success,
    false,
  );
  for (const value of [
    "http://orders.example.com",
    "https://*.example.com",
    "https://127.1",
    "https://[::1]",
    "https://intranet",
    "https://work.local",
    "https://work.localhost",
    "https://work.internal",
    "https://dev.test",
    "https://host.ex-",
    "https://@orders.example.com",
    "https://name:p@orders.example.com",
    "https://orders%2Eexample.com",
    site + ":0",
    site + ":65536",
    site + ":",
    site + "\\a",
    site + " ",
    site + "\n",
    site + "\u200b",
  ]) {
    assert.equal(browserSiteSchema.safeParse(value).success, false, value);
    assert.equal(deviceActionSchema.safeParse({ ...browser, url: value }).success, false, value);
  }
  for (const suffix of ["/orders", "/../", "?", "#"])
    assert.equal(browserSiteSchema.safeParse(site + suffix).success, false);
  assert.deepEqual(
    deviceActionSchema.parse({ ...browser, url: "https://ORDERS.example.com:443/路径?q=1" }),
    { ...browser, url: site + "/%E8%B7%AF%E5%BE%84?q=1" },
  );
  assert.equal(
    deviceActionSchema.safeParse({ ...browser, url: site + "/" + "甲".repeat(500) }).success,
    false,
  );
});

test("站点与浏览器能力成对声明，预检和执行都要绑定网站所有者", () => {
  const policy = {
    root: "/test",
    version: digest,
    capabilities: ["browser"],
    browserSites: [site],
  };
  assert.ok(devicePolicySchema.safeParse(policy).success);
  assert.equal(devicePolicySchema.safeParse({ ...policy, browserSites: undefined }).success, false);
  assert.equal(
    devicePolicySchema.safeParse({ ...policy, capabilities: ["office"] }).success,
    false,
  );
  const message = {
    operationId: randomUUID(),
    deviceId: randomUUID(),
    policyVersion: digest,
    scope: digest,
    expiresAt: Date.now() + 60000,
    operation: browser,
  };
  for (const instruction of [
    { ...message, type: "device.prepare" },
    { ...message, type: "device.execute", deadline: Date.now() + 20000, fingerprint: digest },
  ]) {
    const valid = {
      ...instruction,
      browserAccess: {
        ownerId: "me",
        memberId: "me",
        memberName: "小林",
        botName: "助手",
        chatName: "助手",
        model: "test",
      },
    };
    assert.equal(
      deviceServerSchema.safeParse({
        ...valid,
        browserAccess: { ...valid.browserAccess, memberId: "other" },
      }).success,
      false,
    );
    assert.ok(deviceServerSchema.safeParse(valid).success);
    assert.equal(deviceServerSchema.safeParse(instruction).success, false);
    assert.equal(
      deviceServerSchema.safeParse({ ...valid, operation: { action: "disk" } }).success,
      false,
    );
    assert.equal(
      deviceServerSchema.safeParse({ ...valid, computerContext: randomUUID() }).success,
      false,
    );
    assert.equal(
      deviceServerSchema.safeParse({ ...valid, operation: { ...browser, cookies: "x" } }).success,
      false,
    );
  }
});

test("设备只读工具只接受固定操作和指定的相对路径，文本回执有上限", () => {
  for (const path of ["a.docx", "folder/表格.XLSX", "slides.pptx"])
    assert.ok(deviceActionSchema.safeParse({ action: "office", path }).success);
  for (const path of ["./a.docx", "../a.docx", "/a.docx", "foo.xlsm", "foo.pdf", "file.xlsx/"])
    assert.equal(deviceActionSchema.safeParse({ action: "office", path }).success, false);
  for (const op of ["branch", "log", "status"])
    assert.ok(deviceActionSchema.safeParse({ action: "git", cwd: ".", op }).success);
  for (const op of ["push", "checkout", "log --all", "status "])
    assert.equal(deviceActionSchema.safeParse({ action: "git", cwd: ".", op }).success, false);
  const output = { kind: "text", text: "x".repeat(24000) };
  assert.ok(deviceOutcomeSchema.safeParse(output).success);
  for (const invalid of [
    { ...output, text: output.text + "a" },
    { ...output, text: "" },
    { ...output, cookie: "x" },
  ])
    assert.equal(deviceOutcomeSchema.safeParse(invalid).success, false);
});

test("设备选择限制到具体设备和动作，空列表与自动模式不同", () => {
  const id = randomUUID();
  const target = { deviceId: id, capabilities: ["git"] };
  const parsed = taskDeviceTargetsSchema.parse([target]);
  assert.ok(withinTaskDevices(undefined, id, "git"));
  assert.ok(withinTaskDevices(parsed, id, "git"));
  assert.equal(withinTaskDevices([], id, "git"), false);
  assert.equal(withinTaskDevices(parsed, id, "office"), false);
  assert.equal(withinTaskDevices(parsed, randomUUID(), "git"), false);
  for (const invalid of [
    [target, target],
    [{ ...target, capabilities: [] }],
    [{ ...target, capabilities: ["git", "git"] }],
    [{ ...target, ownerId: "x" }],
  ])
    assert.equal(taskDeviceTargetsSchema.safeParse(invalid).success, false);
});
