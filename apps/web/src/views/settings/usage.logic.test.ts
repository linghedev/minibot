/**
 * 用量卡片的显示口径。次数按来源分开，缺价或极小的估算都不能被看成免费。
 */
import assert from "node:assert/strict";
import { test } from "node:test";
import type { UsageTotals } from "@minibot/protocol/api";
import { reminderText, tokenCount, usageCost, usageCounts } from "./usage.logic.ts";

const row: UsageTotals = {
  input: 100,
  output: 200,
  cacheRead: 300,
  cacheWrite: 400,
  runs: 2,
  selections: 0,
  uncovered: 0,
};

test("接话判断单独计次，没有 Bot 执行时只列判断", () => {
  assert.equal(usageCounts(row), "执行 2 次");
  assert.equal(usageCounts({ ...row, selections: 1 }), "执行 2 次 · 接话判断 1 次");
  assert.equal(usageCounts({ ...row, runs: 0, selections: 1200 }), "接话判断 1,200 次");
});

test("估算标明美元和缺口，全部缺价时没有金额，极小的金额不舍入成零", () => {
  assert.equal(usageCost({ ...row, uncovered: 2 }), "费用估算未覆盖 2 次");
  assert.equal(
    usageCost({ ...row, estimatedUsd: 1.5, uncovered: 1 }),
    "估算 1.50 美元 · 1 次未覆盖",
  );
  assert.equal(usageCost({ ...row, estimatedUsd: 1e-7 }), "估算不足 0.0001 美元");
  assert.equal(usageCost({ ...row, estimatedUsd: 0.0001 }), "估算 0.0001 美元");
});

test("月度提醒按四类 token 之和判断，达到时提示，关闭或未达到时不提示", () => {
  assert.equal(tokenCount(row), 1000);
  assert.equal(reminderText(row, undefined), undefined);
  assert.equal(reminderText(row, 1001), undefined);
  assert.equal(reminderText(row, 1000), "本月已达到 1,000 token，任务照常执行。");
  assert.equal(reminderText({ ...row, cacheRead: 1_000_000 }, 1000), reminderText(row, 1000));
});
