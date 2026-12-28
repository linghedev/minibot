/** 两个协议入口共用的业务来源、规则和 runner 调用校验。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { parseRunnerMessage } from "#runner/messages.ts";
import { sourceReadArgsSchema, watchRuleSchema } from "./watch.ts";

const table = { kind: "feishu_table", baseId: "base", tableId: "tbl" };
const checks = { kind: "github_checks", owner: "minibot", repo: "demo-repo", number: 1 };
const read = (args: unknown) =>
  parseRunnerMessage(
    JSON.stringify({ type: "call", jobId: "j", callId: "c", tool: "source_read", args }),
  );

test("只允许固定业务资源，拒绝 URL、路径、凭证、冒用其他 Bot 和多余字段", () => {
  for (const source of [
    checks,
    table,
    { ...table, viewId: "view" },
    { ...table, recordId: "rec" },
    { kind: "feishu_doc", documentId: "docx" },
    { kind: "feishu_calendar" },
  ])
    assert.ok(read({ source }));
  for (const source of [
    { kind: "url", url: "https://example.org" },
    { ...checks, owner: "example.org/path" },
    { ...checks, repo: ".." },
    { ...checks, repo: "a%2fb" },
    { ...checks, repo: "a?token=hidden" },
    { ...checks, repo: "ghp_99999999999999999" },
    { ...checks, number: 0 },
    { ...checks, number: 1.5 },
    { ...checks, token: "private" },
    { ...checks, host: "http://localhost" },
    { ...table, baseId: "../secret" },
    { ...table, viewId: "v", recordId: "r" },
    { ...table, appId: "other" },
    { kind: "feishu_calendar", calendarId: ".." },
    { kind: "feishu_doc", documentId: "doc#key" },
  ])
    assert.equal(read({ source }), undefined);
  assert.equal(read({ source: checks, botId: "other" }), undefined);
  assert.equal(read({ source: checks, headers: {} }), undefined);
});

test("日历起止时间必须成对指定、带时区、最多 31 天", () => {
  const source = {
    kind: "feishu_calendar",
    calendarId: "example@group.calendar.feishu.cn",
    from: "2026-06-01T12:00:00+08:00",
  };
  assert.ok(read({ source: { ...source, until: "2026-07-02T04:00:00Z" } }));
  assert.equal(read({ source: { ...source, until: "2026-07-02T04:00:01Z" } }), undefined);
  assert.equal(read({ source }), undefined);
  assert.equal(read({ source: { ...source, until: source.from } }), undefined);
  assert.equal(read({ source: { ...source, until: "2026-06-02T12:00:00" } }), undefined);
  assert.equal(
    sourceReadArgsSchema.safeParse({
      source: { ...source, calendarId: undefined, until: "2026-06-02T12:00:00Z" },
    }).success,
    false,
  );
});

test("规则字段按条件区分，拒绝可能带入监控记录的链接和凭证", () => {
  for (const condition of [
    { kind: "changed" },
    { kind: "added" },
    { kind: "contains", text: "新订单" },
    { kind: "equals", field: "状态", value: "通过" },
    { kind: "gte", value: 30, field: "count" },
    { kind: "lte", field: "价格", value: 100 },
    { kind: "drop", field: "价格", percent: 10 },
  ])
    assert.ok(watchRuleSchema.safeParse({ source: table, condition }).success);
  for (const condition of [
    { kind: "added", recipient: "id" },
    { kind: "contains", text: " " },
    { kind: "contains", text: "https://a.test?token=test" },
    { kind: "contains", text: "/files/download?X-Amz-Signature=sample" },
    { kind: "contains", text: "Authorization: Basic sample-header" },
    { kind: "equals", field: "状态", value: "密钥：请隐藏" },
    { kind: "equals", field: "状态", value: "Bearer invalid" },
    { kind: "changed", field: "key\0field" },
    { kind: "gte", field: "count", value: Infinity },
    { kind: "lte", value: "1", field: "count" },
    { kind: "drop", field: "价格", percent: 0 },
    { kind: "drop", field: "价格", percent: 101 },
  ])
    assert.equal(watchRuleSchema.safeParse({ source: table, condition }).success, false);
  assert.equal(
    watchRuleSchema.safeParse({
      source: { kind: "feishu_doc", documentId: "d" },
      condition: { kind: "added" },
    }).success,
    false,
  );
});
