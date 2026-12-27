/** 验证 browser 工具启用条件、隔离策略和传给浏览器之前的参数校验。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { BrowserArgs } from "@minibot/protocol";
import { browserFeature } from "./browser.ts";
import type { FeatureContext } from "./features.ts";

test("浏览器工具只在已配置时出现，结果私有且不重放", async () => {
  const ctx = { job: { model: { input: ["text", "image"] } } } as FeatureContext;
  assert.deepEqual(browserFeature.tools?.(ctx), []);
  const seen: BrowserArgs[] = [];
  const [tool] =
    browserFeature.tools?.({
      ...ctx,
      capabilities: {
        browser: {
          async execute(args) {
            seen.push(args);
            return { text: "屏幕截图", images: [{ mime: "image/jpeg", data: "YWJj" }] };
          },
          async close() {},
        },
      },
    }) ?? [];
  assert.ok(tool);
  assert.equal(tool.name, "browser");
  assert.deepEqual(tool.policy, {
    execution: "sequential",
    replay: "never",
    visibility: "private",
  });
  const ref = "0000000000000000-1";
  for (const args of [
    { op: "upload", ref, path: "/fixture.txt" },
    { op: "upload", ref, path: "one/../fixture.txt" },
    { op: "upload", ref, path: "C:\\fixture.txt" },
    { op: "screenshot", args: "--disable-web-security" },
    { op: "eval", text: "fixture" },
  ])
    await assert.rejects(tool.execute(args), /参数无效/);
  assert.deepEqual(seen, []);
  assert.deepEqual(await tool.execute({ op: "screenshot" }), {
    text: "屏幕截图",
    images: [{ mime: "image/jpeg", data: "YWJj" }],
  });
  assert.deepEqual(seen, [{ op: "screenshot" }]);
});

test("文本模型使用结构快照，截图请求不会传给浏览器", async () => {
  const ctx = { job: { model: { input: ["text"] } } } as FeatureContext;
  const [tool] =
    browserFeature.tools?.({
      ...ctx,
      capabilities: {
        browser: {
          async execute(args) {
            return { text: args.op };
          },
          async close() {},
        },
      },
    }) ?? [];
  assert.ok(tool);
  await assert.rejects(tool.execute({ op: "screenshot" }), /请用 snapshot/);
  assert.deepEqual(await tool.execute({ op: "snapshot" }), { text: "snapshot" });
});
