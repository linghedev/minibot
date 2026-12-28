import assert from "node:assert/strict";
import { test } from "node:test";
import type { Message } from "@minibot/protocol/api";
import { extractTeamSkill } from "./team-skill.logic.ts";

function reply(text: string): Message {
  return {
    id: "m",
    chatId: "c",
    createdAt: 0,
    author: { kind: "bot", id: "b" },
    reference: { id: "q", author: { kind: "member", id: "u" }, text },
    parts: [{ kind: "text", text: "## 纪要\n1. 核对结论\n2. 列出待办" }],
  };
}

test("从成功回复提取步骤、显式参数和交付要求", () => {
  const draft = extractTeamSkill(reply("@助手 请汇总讨论；主题：发版；期望产出：纪要文档"));
  assert.equal(draft.name, "汇总讨论");
  assert.equal(draft.botId, "b");
  assert.equal(draft.output, "纪要文档");
  assert.deepEqual(draft.fields, [{ label: "主题", value: "发版" }]);
  assert.match(draft.steps, /核对结论/);
});

test("口语里的时间、格式和主题可替换，工作记录不带工具原文", () => {
  const source = reply("请整理上周关于搜索的反馈，输出表格");
  source.parts.unshift({
    kind: "tool",
    id: "t",
    tool: "web_search",
    state: "ok",
    target: "旧关键词",
    output: "旧结果",
  });
  const draft = extractTeamSkill(source);
  assert.deepEqual(
    draft.fields.map((f) => f.value),
    ["上周", "表格", "搜索"],
  );
  assert.doesNotMatch(draft.steps, /上周|旧关键词|旧结果/);
  assert.match(draft.steps, /搜索与主题相关/);
  assert.equal(draft.output, "纪要");
});
