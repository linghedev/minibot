import assert from "node:assert/strict";
import { test } from "node:test";
import {
  activeMention,
  applyMention,
  activeSkill,
  applySkill,
  skillChoices,
} from "./composer.logic.ts";

test("@ 在开头或空白之后才算", () => {
  assert.deepEqual(activeMention("@db", 3), { start: 0, query: "db" });
  assert.deepEqual(activeMention("看看 @", 4), { start: 3, query: "" });
  assert.equal(activeMention("ops@ex", 6), undefined);
});

test("@ 后面已经有空白就不算正在输入", () => {
  assert.equal(activeMention("@db-01 看看", 9), undefined);
});

test("只看光标前面的部分", () => {
  assert.deepEqual(activeMention("@db 看看", 3), { start: 0, query: "db" });
});

test("替换正在输入的提及并补空格，光标移到空格后", () => {
  const value = "请 @d 看看";
  const result = applyMention(value, 4, { start: 2, query: "d" }, "db-01");
  assert.deepEqual(result, { value: "请 @db-01  看看", caret: 9 });
});

const bots = [{ name: "DB" }, { name: "DB 二组" }, { name: "研发" }];

test("/ 技能选择器支持中文搜索、显式命令、多位 Bot 和含空格的名称", () => {
  for (const [text, query] of [
    ["/", ""],
    ["/skill:find", "find"],
    ["@DB 二组 @研发 /追问", "追问"],
  ] as const) {
    assert.deepEqual(activeSkill(text, text.length, bots), { start: text.indexOf("/"), query });
  }
  for (const text of [
    "帮我看看 /home",
    "https://example.org/",
    "/var/tmp",
    "//",
    "/grill-me ",
    "@未知 /",
    "/a.md",
  ])
    assert.equal(activeSkill(text, text.length, bots), undefined);
  assert.equal(activeSkill("/usr/bin", 1, bots), undefined);
});

test("从命令中间选中技能时替换整个词，保留群聊提及和后面的要求", () => {
  const value = "@研发 /gril 我想办场读书会";
  const caret = value.indexOf("i");
  const next = applySkill(value, caret, activeSkill(value, caret, bots)!, "grill-me");
  assert.equal(next.value, "@研发 /grill-me 我想办场读书会");
  assert.equal(next.value.slice(next.caret), "我想办场读书会");
});

test("单聊只列出目标 Bot 可见的技能。群聊先列内置和团队技能，再根据被提到的 Bot 取交集", () => {
  const builtin = { name: "grill-me", description: "追问", builtin: true };
  const local = { name: "ops", description: "机器", builtin: false };
  const machines = new Map([
    ["one", { extensions: [], skills: [builtin, local] }],
    ["two", { extensions: [], skills: [builtin] }],
  ]);
  const a = { id: "a", machineId: "one" },
    b = { id: "b", machineId: "two" };
  const members = [
    { name: "pdf", description: "私有", owner: { kind: "bot", botId: "a" } },
    { name: "docs", description: "只有乙", owner: { kind: "bot", botId: "b" } },
    { name: "pdf", description: "共享", owner: { kind: "team" } },
  ] as const;
  const list = (...targets: (typeof a)[]) =>
    skillChoices(members, machines, targets).map((s) => s.name + "-" + s.source);
  assert.deepEqual(list(), ["grill-me-内置", "pdf-团队"]);
  assert.deepEqual(list(a), ["grill-me-内置", "ops-机器", "pdf-Bot 专属"]);
  assert.deepEqual(list(b), ["grill-me-内置", "pdf-团队", "docs-Bot 专属"]);
  assert.deepEqual(list(a, b), ["grill-me-内置", "pdf-多个 Bot"]);
});
