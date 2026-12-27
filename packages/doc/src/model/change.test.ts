/** 回放时同一批共用新建索引，不能改动外部持有的文档、行或补丁。 */
import assert from "node:assert/strict";
import test from "node:test";
import { compileDoc } from "#authoring/compile";
import { launchReport } from "#examples";
import type { Change } from "#schema/index";
import { applyDelta, replayChanges } from "./change.ts";

test("多个位置一次回放等同于逐次读取，重复改行、改节点和重建数据集不污染原版本", () => {
  const base = compileDoc(launchReport);
  const original = structuredClone(base);
  const title = base.nodes.summary!;
  const changes: Change[] = [
    {
      seq: 2,
      delta: {
        nodes: { summary: { ...title, version: 2, props: { title: "第一批" } } },
        rows: { tests: { acceptance: { version: 2, values: { passed: 20 } } } },
      },
    },
    {
      seq: 3,
      delta: {
        nodes: { summary: { ...title, version: 3, props: { title: "第二批" } } },
        rows: { tests: { acceptance: { version: 3, values: { passed: 18 } } } },
      },
    },
    {
      seq: 4,
      delta: { nodes: {}, rows: { tests: { acceptance: null } }, datasets: { tests: null } },
    },
    {
      seq: 5,
      delta: {
        nodes: {},
        datasets: { tests: { columns: { passed: "number" } } },
        rows: { tests: { other: { version: 1, values: { passed: 21 } } } },
      },
    },
    {
      seq: 6,
      delta: { nodes: {}, rows: { tests: { other: { version: 2, values: { passed: 22 } } } } },
    },
  ];
  const input = structuredClone(changes);
  const oneByOne = changes.reduce((doc, { delta, seq }) => applyDelta(doc, delta, seq), base);
  const combined = replayChanges(base, changes);
  assert.deepEqual(combined, oneByOne);
  assert.equal(combined.datasets.tests!.rows.other!.values.passed, 22);
  assert.equal(combined.datasets.tasks, base.datasets.tasks);
  assert.deepEqual(base, original);
  assert.deepEqual(changes, input);
  assert.equal(replayChanges(base, []), base);
  assert.deepEqual(
    replayChanges(base, changes.slice(0, 2)).datasets.tests!.rows.acceptance!.values,
    { passed: 18 },
  );
  assert.deepEqual(base, original);
});
