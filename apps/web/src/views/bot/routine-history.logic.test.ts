import assert from "node:assert/strict";
import { test } from "node:test";
import { historyFilter, historyTime, steerSummary, watchSummary } from "./routine-history.logic.ts";

const read = (search: string) => historyFilter(new URLSearchParams(search));

test("回执区分等待、已接收和已应用，原任务结束后不会把接收误写成应用", () => {
  const target = { name: "备份助手", botId: "backup" };
  assert.equal(
    steerSummary({ ...target, delivery: "pending", status: "running" }),
    "备份助手 · 等待接收插话 · 原任务正在处理",
  );
  assert.equal(
    steerSummary({ ...target, delivery: "accepted", status: "running" }),
    "备份助手 · 已接收插话 · 原任务正在处理",
  );
  assert.equal(
    steerSummary({ ...target, delivery: "accepted", status: "partial" }),
    "备份助手 · 未应用插话 · 原任务部分完成",
  );
  assert.equal(
    steerSummary({ ...target, delivery: "applied", status: "failed" }),
    "备份助手 · 已应用插话 · 原任务执行失败",
  );
});

test("执行记录入口单独可分享，简报指向的发生记录优先于列表筛选", () => {
  assert.equal(read(""), undefined);
  assert.equal(read("history=none&occurrence=&routineId="), undefined);
  assert.deepEqual(read("history=all"), {});
  assert.deepEqual(read("history=all&routineId=one"), { routineId: "one" });
  assert.deepEqual(read("routineId=one&occurrence=old%2Bid"), { occurrence: "old+id" });
});

test("记录里的计划和实际时间使用原时区，夏令时切换和旧浏览器不认识的时区都能核对", () => {
  const ny = historyTime("America/New_York");
  assert.equal(ny.zone, "America/New_York");
  assert.match(ny.format(Date.parse("2027-03-14T06:59:59Z")), /01:59:59$/);
  assert.match(ny.format(Date.parse("2027-03-14T07:00:00Z")), /03:00:00$/);
  const utc = historyTime("No/Such_Zone");
  assert.equal(utc.zone, "UTC");
  assert.equal(utc.format(0), "1970-01-01 00:00:00");
});

test("监控条件同时说明来源、单位和门槛，全文检查不会丢掉内容标签", () => {
  const source = { kind: "feishu_table", baseId: "base", tableId: "signups" } as const;
  assert.equal(
    watchSummary({ source, condition: { kind: "gte", field: "count", value: 30 } }),
    "飞书多维表格 · 条目数达到或超过 30",
  );
  assert.equal(
    watchSummary({
      source: { kind: "github_checks", owner: "team", repo: "bot", number: 42 },
      condition: { kind: "equals", field: "conclusion", value: "failure" },
    }),
    "GitHub 检查 team/bot #42 · 检查结果为「failure」",
  );
  assert.equal(
    watchSummary({ source, condition: { kind: "contains", text: "确认" } }),
    "飞书多维表格 · 内容包含「确认」",
  );
  assert.equal(watchSummary({ source, condition: { kind: "changed" } }), "飞书多维表格 · 内容变化");
  assert.equal(
    watchSummary({ source, condition: { kind: "drop", field: "余量", percent: 10 } }),
    "飞书多维表格 · 余量比初始值下降至少 10%",
  );
});
