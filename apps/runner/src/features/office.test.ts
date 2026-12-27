import assert from "node:assert/strict";
import { test } from "node:test";
import type { Office } from "#capabilities/office/index.ts";
import type { FeatureContext } from "./features.ts";
import { officeFeature } from "./office.ts";

function context(office?: Office, vision = false): FeatureContext {
  return {
    job: { model: { input: vision ? ["text", "image"] : ["text"] } } as FeatureContext["job"],
    capabilities: { office },
    serverUrl: "https://example.invalid",
    async call() {
      throw new Error("本地 Office 工具不可调用 server");
    },
  };
}

test("Office 按任务登记，拒绝额外参数并使用不可重放的摘要策略", async () => {
  assert.deepEqual(officeFeature.tools?.(context()), []);
  let calls = 0;
  const tool = officeFeature.tools?.(
    context({
      async execute(args) {
        calls++;
        assert.deepEqual(args, { op: "capabilities" });
        return { text: "当前格式" };
      },
    }),
  )?.[0];
  assert.ok(tool);
  assert.equal(tool.name, "office");
  assert.deepEqual(tool.policy, {
    execution: "sequential",
    replay: "never",
    visibility: "summary",
  });
  await assert.rejects(tool.execute({ op: "capabilities", extra: true }), /Office 参数无效/);
  assert.equal(calls, 0);
  assert.equal(await tool.execute({ op: "capabilities" }), "当前格式");
  assert.equal(calls, 1);
});

test("只有视觉模型收到图片，任何模型都能得到工作区成果路径", async () => {
  const result = {
    text: '{"images":[{"path":"outputs/s1/page-0001.png"}]}',
    images: [{ mime: "image/png", data: "fixture" }],
  };
  const signal = new AbortController().signal;
  const office: Office = {
    async execute(args, actualSignal) {
      assert.deepEqual(args, { op: "render", path: "example.docx", pages: [1] });
      assert.equal(actualSignal, signal);
      return result;
    },
  };
  const input = { op: "render", path: "example.docx", pages: [1] };
  assert.equal(
    await officeFeature.tools?.(context(office))?.[0]?.execute(input, signal),
    result.text,
  );
  assert.deepEqual(
    await officeFeature.tools?.(context(office, true))?.[0]?.execute(input, signal),
    result,
  );
});
