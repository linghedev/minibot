/** 会议与聊天摘录中的建议字段要能独立修改。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { extractMeeting } from "./extract.ts";
test("识别明确归属，问题仍待讨论", () => {
  const { items } = extractMeeting({
    title: "",
    source: "待办：小林负责周五前更新文档。小乔：我明天发版。尚未决定是否改名？",
  });
  assert.deepEqual(
    items.map(({ kind, text, owner, due }) => [kind, text, owner, due]),
    [
      ["task", "更新文档", "小林", "周五"],
      ["task", "发版", "小乔", "明天"],
      ["point", "尚未决定是否改名？", "", ""],
    ],
  );
});
