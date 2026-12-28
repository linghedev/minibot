import assert from "node:assert/strict";
import { test } from "node:test";
import { hookCurl } from "./triggers.logic.ts";

test("curl 示例按过滤规则拼出嵌套 JSON，单引号保留在参数内", () => {
  const command = hookCurl("https://example.org/hook/token", {
    field: "issue.title",
    value: "it's open",
  });
  assert.ok(command.endsWith(`--data-raw '{"issue":{"title":"it'"'"'s open"}}'`));
});
