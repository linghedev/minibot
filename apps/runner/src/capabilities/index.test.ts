/** 验证部署配置在创建适配器之前按能力分别校验。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { createCapabilitiesFactory } from "./index.ts";

const browser = {
  browserPython: process.execPath,
  browserExecutable: process.execPath,
  browserOrigins: " https://one.example.com, https://two.example.com:8443 ",
};

test("只有 Node 路径时能力默认关闭，浏览器的配置也无需 Node", () => {
  const errors: string[] = [];
  const report = (message: string) => void errors.push(message);
  assert.equal(createCapabilitiesFactory({ node: process.execPath }, report), undefined);
  assert.equal(typeof createCapabilitiesFactory(browser, report), "function");
  assert.deepEqual(errors, []);
});

test("浏览器需要专用程序，站点可省略或限定到内网 HTTPS 服务", () => {
  for (const browserOrigins of [undefined, "https://127.0.0.1:8080", "https://test.lan"]) {
    const factory = createCapabilitiesFactory({ ...browser, browserOrigins });
    assert.ok(factory?.({ botId: "bot", sessionId: "session" })?.browser);
  }
  for (const invalid of [
    { browserPython: undefined },
    { browserExecutable: undefined },
    { browserOrigins: "http://one.example.com" },
    { browserOrigins: "https://*.example.com" },
    { browserOrigins: "https://one.example.com/private-token" },
    { browserOrigins: "https://one.example.com," },
    { browserActions: "private-token" },
  ]) {
    const errors: string[] = [];
    const factory = createCapabilitiesFactory({ ...browser, ...invalid }, (message) =>
      errors.push(message),
    );
    assert.equal(factory, undefined);
    assert.equal(errors.length, 1);
    assert.match(errors[0]!, /MINIBOT_BROWSER_ORIGINS/);
    assert.doesNotMatch(errors[0]!, /private-token|one\.example\.com/);
  }
});

test("一个能力配置无效时可以使用另一项，诊断只提配置项", () => {
  const errors: string[] = [];
  const report = (message: string) => void errors.push(message);
  assert.equal(
    typeof createCapabilitiesFactory({ ...browser, officePython: "private/python" }, report),
    "function",
  );
  assert.equal(
    typeof createCapabilitiesFactory(
      { officePython: process.execPath, browserExecutable: "private/chromium" },
      report,
    ),
    "function",
  );
  assert.equal(
    createCapabilitiesFactory({ dsoffice: process.execPath, node: "private/node" }, report),
    undefined,
  );
  assert.deepEqual(
    errors.map((error) => error.match(/MINIBOT_[A-Z_]+/)?.[0]),
    ["MINIBOT_OFFICE_PYTHON", "MINIBOT_BROWSER_PYTHON", "MINIBOT_DSOFFICE"],
  );
  for (const error of errors) assert.doesNotMatch(error, /private\//);
});
