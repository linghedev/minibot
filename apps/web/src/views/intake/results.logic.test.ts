import assert from "node:assert/strict";
import { test } from "node:test";
import type { IntakeResults } from "@minibot/protocol/api";
import { breakdown, intakeDraft } from "./results.logic.ts";

const form: IntakeResults = {
  id: "form",
  title: "需求",
  closed: true,
  questions: [
    { kind: "multiple", label: "涉及团队", options: ["产品", "研发", "设计"] },
    { kind: "long", label: "说明", options: [] },
  ],
  entries: [
    { id: "a", createdAt: 1, answers: [["产品", "研发"], ["导出"]] },
    { id: "b", createdAt: 2, answers: [["研发"], ["搜索"]] },
  ],
};
test("多选按份数统计，保留没有人选的选项", () => {
  assert.deepEqual(breakdown(form), [
    {
      number: 1,
      label: "涉及团队",
      counts: [
        { option: "产品", count: 1 },
        { option: "研发", count: 2 },
        { option: "设计", count: 0 },
      ],
    },
  ]);
});
test("草稿包含原始回答，长表单转成完整附件", () => {
  const draft = intakeDraft(form, "待办");
  assert.match(draft.text, /待办.*\n.*导出.*搜索/);
  assert.equal(draft.attachment, undefined);
  const entries = Array.from({ length: 6 }, (_, i) => ({
    id: String(i),
    createdAt: i,
    answers: [["研发"], ["长".repeat(4000)]],
  }));
  const large = intakeDraft({ ...form, entries }, "纪要");
  assert.ok(large.attachment);
  assert.equal(JSON.parse(large.attachment).entries.length, 6);
  assert.match(large.text, /附件/);
});
