/** 验证正文摘录、来源署名和离开站点后的 Markdown 链接。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { draftFrom, markdown, extendDraft } from "./draft.ts";

test("按来源区分结论和未完成的事项", () => {
  const draft = draftFrom(
    [
      {
        source: { kind: "chat", id: "group", name: "发布" },
        messages: [
          {
            id: "1",
            createdAt: 1,
            chatId: "group",
            author: { kind: "member", id: "member" },
            parts: [
              { kind: "doc", docId: "other", title: "升级说明", summary: "升级路径" },
              {
                kind: "text",
                text: "目标是支持离线安装。决定先做桌面版。下一步补截图。尚未决定发布日期。待办已完成。",
              },
            ],
          },
        ],
      },
      { source: { kind: "doc", id: "abc", name: "说明" }, note: "安装步骤", bot: "助手" },
    ],
    new Map([["member", "林舟"]]),
    new Map(),
  );
  assert.match(draft.resources, /升级说明：升级路径/);
  assert.match(draft.background, /目标是支持离线安装/);
  assert.equal(draft.decisions, "发布：决定先做桌面版。");
  assert.match(draft.tasks, /下一步补截图/);
  assert.doesNotMatch(draft.tasks, /已完成/);
  assert.equal(draft.people, "成员 · 林舟\nBot · 助手");
  const exported = markdown(
    { ...draft, id: "a", version: 2, publisher: "成员", createdAt: 1 },
    "https://team.example",
  );
  assert.ok(exported.includes("[说明](https://team.example/docs/abc)"));
  assert.ok(exported.includes("第 2 版"));
});

test("成员导入的文档按成员署名，追加资料保留手写背景和版本", () => {
  const extra = draftFrom(
    [{ source: { kind: "doc", id: "doc", name: "指南" }, member: "小林", note: "安装步骤" }],
    new Map(),
    new Map(),
  );
  const base = { id: "pack", version: 2 };
  const result = extendDraft({ ...extra, base, background: "第一段\n\n第二段" }, extra);
  assert.equal(result.people, "成员 · 小林");
  assert.equal(result.sources.length, 1);
  assert.deepEqual(result.base, base);
  assert.equal(result.background, "第一段\n\n第二段\n安装步骤");
});
