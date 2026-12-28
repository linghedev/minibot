/** 输入框的提及、技能查找和群聊派发预览。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { findMentions } from "@minibot/protocol/api";
import {
  activeMention,
  applyMention,
  activeSkill,
  applySkill,
  beginMention,
  composerRecipients,
  insertedMentions,
  mentionChoices,
  skillChoices,
} from "./composer.logic.ts";

const bots = [
  { id: "db", name: "DB" },
  { id: "db2", name: "DB 二组" },
  { id: "dev", name: "研发" },
];

test("识别句首、中文标点后的半角和全角 @，避开邮箱地址", () => {
  assert.deepEqual(activeMention("@db", 3), { start: 0, query: "db" });
  assert.deepEqual(activeMention("看看 @", 4), { start: 3, query: "" });
  assert.deepEqual(activeMention("看看，＠研", 5), { start: 3, query: "研" });
  assert.equal(activeMention("ops@ex", 6), undefined);
});

test("名称包含空格时继续搜索，输入正文后关闭选单", () => {
  assert.deepEqual(activeMention("@db 二", 5, bots), { start: 0, query: "db 二" });
  assert.equal(activeMention("@ 看看", 4, bots), undefined);
  assert.equal(activeMention("@DB 看看", 6, bots), undefined);
  assert.equal(activeMention("@db-01 看看", 9), undefined);
});

test("只看光标前面的部分", () => {
  assert.deepEqual(activeMention("@db 看看", 3), { start: 0, query: "db" });
});

test("从按钮插入提及不会把光标后的正文替换掉", () => {
  const { value, caret } = beginMention("请看看", 1, 1);
  assert.deepEqual(applyMention(value, caret, activeMention(value, caret)!, "小李"), {
    value: "请 @小李 看看",
    caret: 6,
  });
  assert.deepEqual(beginMention("请 @", 3, 3), { value: "请 @", caret: 3 });
  assert.deepEqual(beginMention("A@example.org", 0, 13), { value: "@", caret: 1 });
});

test("替换正在输入的提及并补空格，光标移到空格后", () => {
  const value = "请 @d 看看";
  const result = applyMention(value, 4, { start: 2, query: "d" }, "db-01");
  assert.deepEqual(result, { value: "请 @db-01 看看", caret: 9 });
});

test("从提及中间换 Bot 时替换完整名称，保留标点、换行和其他提及", () => {
  const value = "请 ＠DB 二组，看看\n@DB 也来";
  const next = applyMention(value, 4, activeMention(value, 4, bots)!, "研发", bots);
  assert.deepEqual(next, { value: "请 @研发 ，看看\n@DB 也来", caret: 6 });
  const partial = "@partia，看看";
  assert.deepEqual(applyMention(partial, 4, activeMention(partial, 4)!, "研发"), {
    value: "@研发 ，看看",
    caret: 4,
  });
});

test("按大小写无关的名称查找，完全匹配和前缀排在前面，保留长列表的全部结果", () => {
  const extra = Array.from({ length: 10 }, (_, i) => ({ name: `meow${i}` }));
  const names = [{ name: "副本 Meow" }, { name: "Meow" }, ...extra];
  assert.deepEqual(
    mentionChoices(names, "mEoW", false).matches.map(({ name }) => name),
    ["Meow", ...extra.map(({ name }) => name), "副本 Meow"],
  );
  assert.deepEqual(mentionChoices(bots, "没有", true), { matches: [], everyone: undefined });
});

test("全选须显式启用，按选单候选原样插入所有的真实名称", () => {
  const members = [bots[2]!, bots[0]!];
  assert.equal(mentionChoices(members, "", undefined).everyone, undefined);
  assert.equal(mentionChoices(members.slice(0, 1), "", true).everyone, undefined);
  const many = Array.from({ length: 9 }, (_, i) => ({ name: `Bot ${i}` }));
  assert.deepEqual(
    mentionChoices(many, "全体 Bot", true).everyone,
    many.map(({ name }) => name),
  );
  const names = mentionChoices(members, "所有", true).everyone!;
  assert.deepEqual(names, ["研发", "DB"]);
  const value = "@所有 二组请看看";
  const next = applyMention(value, 3, { start: 0, query: "所有" }, names, bots);
  assert.deepEqual(findMentions(next.value, bots), ["dev", "db"]);
  assert.equal(next.value, "@研发 @DB\n 二组请看看");
});

test("点人或引用人的消息只通知人，点多个 Bot 按首次出现顺序去重", () => {
  const fallback = {
    botId: undefined,
    leadBotId: "dev",
    quotedBotId: undefined,
    members: new Set(["db", "dev"]),
  };
  const mentions = insertedMentions(0, [{ kind: "member", id: "li", name: "「研发」" }]);
  assert.deepEqual(mentions, [{ kind: "member", id: "li", start: 0, end: 5 }]);
  assert.deepEqual(
    composerRecipients("@「研发」", bots, { ...fallback, mentions, quotedBotId: "db" }),
    { targets: [] },
  );
  assert.deepEqual(composerRecipients("明天见", bots, { ...fallback, quotedNonBot: true }), {
    targets: [],
  });
  const mixed = insertedMentions(0, [
    { kind: "bot", id: "db", name: "DB" },
    { kind: "member", id: "li", name: "「研发」" },
    { kind: "bot", id: "dev", name: "研发" },
    { kind: "bot", id: "db", name: "DB" },
  ]);
  assert.deepEqual(
    composerRecipients("@DB @「研发」 @研发 @DB", bots, { ...fallback, mentions: mixed }),
    { targets: ["db", "dev"] },
  );
});

test("群聊收件人依次按点名、群内引用和负责人，单聊始终交给当前 Bot", () => {
  const fallback = {
    botId: undefined,
    leadBotId: "dev",
    quotedBotId: "db",
    members: new Set(["db", "dev"]),
  };
  assert.deepEqual(composerRecipients("@研发 看看", bots, fallback), { targets: ["dev"] });
  assert.deepEqual(composerRecipients("@研发 @DB 看看", bots, fallback), {
    targets: ["dev", "db"],
  });
  assert.deepEqual(composerRecipients("再看看", bots, fallback), { targets: ["db"] });
  assert.deepEqual(composerRecipients("再看看", bots, { ...fallback, quotedBotId: undefined }), {
    targets: ["dev"],
  });
  assert.deepEqual(composerRecipients("@DB 二组 看看", bots, { ...fallback, botId: "dev" }), {
    targets: ["dev"],
  });
  assert.deepEqual(composerRecipients("@DB 二组 @研发 看看", bots, fallback), {
    targets: [],
    outside: "db2",
  });
  assert.deepEqual(composerRecipients("再看看", bots, { ...fallback, quotedBotId: "db2" }), {
    targets: [],
    issue: "former",
  });
  assert.deepEqual(composerRecipients("@旧名称 看看", bots, fallback), {
    targets: [],
    issue: "unmatched",
  });
  assert.deepEqual(composerRecipients("发给 ops@example.org", bots, fallback), { targets: ["db"] });
});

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
  assert.deepEqual(list(a), ["grill-me-内置", "ops-工作环境", "pdf-Bot 专属"]);
  assert.deepEqual(list(b), ["grill-me-内置", "pdf-团队", "docs-Bot 专属"]);
  assert.deepEqual(list(a, b), ["grill-me-内置", "pdf-多个 Bot"]);
});
