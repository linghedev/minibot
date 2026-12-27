/** 实际输入和估算的校正只延续到下次压缩，图像和工具分别计数。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { ContextSample } from "@minibot/protocol";
import { contextTracker } from "./context.ts";

test("按最近一次真实输入和缓存估算下一轮，压缩后重算", () => {
  const samples: ContextSample[] = [];
  const tracker = contextTracker({ provider: "p", id: "m", contextWindow: 32768 }, (s) =>
    samples.push(s),
  );
  const input = [
    { role: "system", content: "系统", toolsAdded: [{ name: "dummy" }] },
    {
      role: "toolResult",
      content: [
        { type: "image", data: "x".repeat(10000) },
        { type: "text", text: "网页" },
      ],
    },
  ];
  const first = tracker.begin("main", input);
  first({ input: 1200, cacheRead: 800, cacheWrite: 100, output: 28 });
  assert.equal(samples[0]?.input, 2100);
  assert.equal(samples[0]?.images, 1600);
  assert.ok(samples[0]!.results < 100);
  const second = tracker.begin("main", [...input, { role: "user" }]);
  second(undefined);
  assert.ok(samples[1]!.estimated > 2100 && samples[1]!.estimated < 2120);
  tracker.compress("usage");
  tracker.compacted();
  tracker.begin("main", input)(undefined);
  assert.equal(samples[0]?.estimated, samples[2]?.estimated);
  assert.equal(samples[2]?.compactions, 1);
});
