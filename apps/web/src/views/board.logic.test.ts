/** 内置模板都要能直接提交，分层图须保留并行步骤和汇合点。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { startWorkflowSchema } from "@minibot/protocol/api";
import { templates, stages } from "./board.logic.ts";

test("三套模板绑定 Bot 后可发起，展示并行汇合和串行步骤", () => {
  assert.deepEqual(
    templates.map((template) => {
      const steps = template.steps.map((s) => ({ ...s, botId: s.id }));
      startWorkflowSchema.parse({ goal: "一项目标", definition: { ...template, steps } });
      return stages(steps.map((s) => ({ ...s, status: "queued", outputs: [] }))).map(
        (group) => group.length,
      );
    }),
    [
      [2, 1],
      [1, 1, 1],
      [2, 1],
    ],
  );
});
