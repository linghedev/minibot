/** 用假驱动核对打开、排队、取消和清理，域名校验不需要实际请求。 */
import assert from "node:assert/strict";
import { once } from "node:events";
import { setImmediate } from "node:timers/promises";
import { test } from "node:test";
import { BrowserActionError, browserSessionService } from "./session.ts";

const origin = "https://browser-fixture.example.com";
const origins = new Set([origin]);

test("首次合法操作才打开并跨轮复用，同一会话的调用顺序执行", async () => {
  const log: string[] = [];
  const resume = new AbortController();
  const gate = once(resume.signal, "abort");
  const browser = browserSessionService(
    {
      async open() {
        log.push("open");
        return {
          async execute(args) {
            log.push(args.op);
            if (args.op === "navigate") {
              assert.equal(args.url, `${origin}/page?q=fixture#title`);
              await gate;
            }
            return { text: args.op };
          },
          async close() {
            log.push("close");
          },
        };
      },
    },
    origins,
    false,
  );
  for (const url of [
    "http://browser-fixture.example.com",
    "https://browser-fixture.example.com:9443",
    "https://other.browser-fixture.example.com",
    "https://person@browser-fixture.example.com",
    "https://127.0.0.1",
    "file:///fixture",
  ])
    await assert.rejects(browser.execute({ op: "navigate", url }), /只允许访问/);
  await assert.rejects(
    browser.execute({ op: "input", ref: "0000000000000000-1", text: "fixture" }),
    /未授权/,
  );
  assert.deepEqual(log, []);

  const navigate = browser.execute({ op: "navigate", url: `${origin}/page?q=fixture#title` });
  const snapshot = browser.execute({ op: "snapshot" });
  await setImmediate();
  assert.deepEqual(log, ["open", "navigate"]);
  resume.abort();
  assert.deepEqual(await Promise.all([navigate, snapshot]), [
    { text: "navigate" },
    { text: "snapshot" },
  ]);
  await browser.close();
  await browser.close();
  await assert.rejects(browser.execute({ op: "tabs" }), /已关闭/);
  assert.deepEqual(log, ["open", "navigate", "snapshot", "close"]);
});

test("取消运行中的操作会释放旧会话，页面错误仍允许继续使用", async () => {
  let opened = 0;
  let closed = 0;
  const browser = browserSessionService(
    {
      async open() {
        opened += 1;
        return {
          async execute(args, signal) {
            if (args.op === "navigate") {
              await new Promise<never>((_, reject) =>
                signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
              );
            }
            if (args.op === "click") throw new BrowserActionError("元素引用已失效");
            return { text: "ok" };
          },
          async close() {
            closed += 1;
          },
        };
      },
    },
    origins,
    true,
  );
  const controller = new AbortController();
  const timed = browser.execute({ op: "navigate", url: origin }, controller.signal);
  const cancelled = assert.rejects(timed, /已取消/);
  await setImmediate();
  controller.abort();
  await cancelled;
  assert.equal(closed, 1);
  await assert.rejects(
    browser.execute({ op: "click", ref: "0000000000000000-1" }),
    /元素引用已失效/,
  );
  assert.deepEqual(await browser.execute({ op: "tabs" }), { text: "ok" });
  await browser.execute({ op: "close" });
  await browser.close();
  assert.equal(opened, 2);
  assert.equal(closed, 2);
});
