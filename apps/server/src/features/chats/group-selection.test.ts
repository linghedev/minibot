// 群聊只向点名、引用或内容判断选中的 Bot 派发。成员之间的消息和错误的模型输出都不能扩大收件人范围。
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  addressedByName,
  groupTargets,
  selectGroupBots,
  type GroupQuestion,
} from "./group-selection.ts";

const bots = [
  { id: "s", name: "销售", prompt: "查业绩" },
  { id: "w", name: "编辑", prompt: "改稿" },
];
const group = { bots, leadBotId: null, autoReply: true, mentions: [], text: "还有什么要准备？" };
const person = { kind: "member" as const, id: "u", start: 0, end: 3 };
const requested = { kind: "bot" as const, id: "s", start: 4, end: 7 };
const quote = { id: "m", text: "初稿", author: { kind: "bot" as const, id: "w" } };

test("点名胜过引用，引用胜过负责人，单独点人、引用人或已离群的 Bot 都不转给负责人", () => {
  const input = { ...group, leadBotId: "s", autoReply: false, reference: quote };
  assert.deepEqual(groupTargets({ ...input, mentions: [person, requested, requested] }), ["s"]);
  assert.deepEqual(groupTargets({ ...input, mentions: [person] }), []);
  assert.deepEqual(groupTargets({ ...input, text: "这条请 @未知 确认" }), []);
  assert.deepEqual(groupTargets(input), ["w"]);
  assert.deepEqual(groupTargets({ ...input, reference: { ...quote, author: person } }), []);
  assert.deepEqual(groupTargets({ ...input, bots: bots.slice(0, 1) }), []);
  assert.deepEqual(groupTargets({ ...input, reference: undefined }), ["s"]);
  assert.deepEqual(groupTargets({ ...group, autoReply: false }), []);
  assert.deepEqual(groupTargets({ ...group, bots: [] }), []);
});

test("客套话直接略过，夹有工作内容或邮箱时保留语义判断", () => {
  for (const text of [
    "",
    "好的，收到！",
    "好，嗯嗯，谢谢大家👍",
    "OK. Thanks!",
    "不必回复",
    "知道了，辛苦啦。",
  ]) {
    assert.deepEqual(groupTargets({ ...group, text }), [], text);
  }
  for (const text of [
    "收到，辛苦再改一版",
    "发到 test@example.com 好吗？",
    "可以吗？",
    "嗯".repeat(19_980) + "帮我查一下",
  ]) {
    assert.equal(groupTargets({ ...group, text }), undefined);
  }
});

const choose = (text: string, members: string[] = [], forSender = true) =>
  addressedByName(
    { bots, text, recent: [{ speaker: "Bot 编辑", botId: "w", forSender, text: "初稿" }] },
    members,
  );
test("直接称呼成员时安静，称呼 Bot 或简短接续本人提问时沿用明确的收件人", () => {
  assert.deepEqual(choose("销售，帮我看下"), ["s"]);
  assert.deepEqual(choose("销售，请再查一次", ["销售"]), []);
  assert.deepEqual(choose("小林，请帮我看看", ["小林"]), []);
  assert.equal(choose("销售和编辑一起确认一下"), undefined);
  assert.deepEqual(choose("再短一点。"), ["w"]);
  assert.equal(choose("再短一点。", [], false), undefined);
  assert.equal(choose("再短一点，再查一下库存"), undefined);
});

test("允许零到两位候选人，错误、重复、越界或带附加指令的结果全部作废，仍保留用量", async () => {
  const question: GroupQuestion = { bots, text: "要改的文案", recent: [] };
  const usage = { input: 100, output: 2, cacheRead: 3, cacheWrite: 4 };
  const select = (text: string) =>
    selectGroupBots(async () => ({ text, usage }), "faux/m", question, AbortSignal.timeout(1_000));
  assert.deepEqual(await select("[]"), { ids: [], usage });
  assert.deepEqual(await select("[2,1]"), { ids: ["w", "s"], usage });
  assert.deepEqual(await select("```json\n[1]\n```"), { ids: ["s"], usage });
  for (const bad of [
    "",
    "1",
    "[0]",
    "[3]",
    "[1,1]",
    "[1,2,3]",
    "[1.5]",
    '["1"]',
    "[1] 完成",
    "[{ }]",
    '{"ids":[1]}',
  ]) {
    assert.deepEqual(await select(bad), { usage }, bad);
  }
});

test("判断模型只看到有限的公开文字、候选名称和职责，不能读取成员编号或内部字段", async () => {
  const source = { ...bots[0]!, prompt: "甲".repeat(300), memory: "私有记忆" };
  const extra = { speaker: "当前成员", text: "乙".repeat(500), botId: "内部编号", forSender: true };
  await selectGroupBots(
    async ({ modelRef, text }) => {
      assert.equal(modelRef, "faux/m");
      assert.doesNotMatch(text, /私有记忆|内部编号|forSender/);
      const request = JSON.parse(text);
      assert.deepEqual(request.candidates, [{ number: 1, name: "销售", role: "甲".repeat(240) }]);
      assert.equal(request.recent.length, 8);
      assert.equal(request.recent[0].text.length, 360);
      assert.equal(request.current.length, 1800);
      return { text: "[]" };
    },
    "faux/m",
    { bots: [source], recent: Array.from({ length: 11 }, () => extra), text: "丙".repeat(2100) },
    AbortSignal.timeout(1_000),
  );
});
