import assert from "node:assert/strict";
import { test } from "node:test";
import {
  findMentions,
  memberMentionText,
  resolveMentions,
  sendMessageBodySchema,
} from "./messages.ts";

const article = { id: "bot1", name: "编辑" };
const bot = { id: "bot2", name: "编辑部" };
const person = { id: "user1", name: "编辑" };
const other = { id: "user2", name: "小王" };
const bots = [article, bot];
const people = [person, other];

test("人和 Bot 同名时保留原来的文字点名，选人有独立称呼，重复提及保留每个位置", () => {
  assert.equal(memberMentionText(person, bots, people), "@「编辑」");
  assert.equal(memberMentionText(other, bots, people), "@小王");
  const text = "🤝 @「编辑」 @编辑 @编辑部 @编辑";
  const resolved = resolveMentions(text, bots, people);
  assert.deepEqual(resolved, [
    { kind: "member", id: person.id, start: 3, end: 8 },
    { kind: "bot", id: article.id, start: 9, end: 12 },
    { kind: "bot", id: bot.id, start: 13, end: 17 },
    { kind: "bot", id: article.id, start: 18, end: 21 },
  ]);
  assert.deepEqual(findMentions(text, bots), [article.id, bot.id]);
  assert.deepEqual(resolveMentions(text, bots, people, resolved), resolved);
});

test("同名人员按编号区分，未指定的重名不通知任意一人，称呼中不泄露邮箱", () => {
  const first = { id: "abcd14", name: "王玥" };
  const second = { id: "abcd25", name: "王玥" };
  const users = [first, second];
  const a = memberMentionText(first, [], users);
  const b = memberMentionText(second, [], users);
  assert.notEqual(a, b);
  assert.deepEqual(resolveMentions("@王玥", [], users), []);
  assert.deepEqual(
    resolveMentions(b + " " + a, [], users).map((m) => m.id),
    [second.id, first.id],
  );
  const selected = [{ kind: "member", id: second.id, start: 0, end: 3 }] as const;
  assert.deepEqual(resolveMentions("@王玥", [], users, selected), selected);
  assert.deepEqual(resolveMentions("@王玥", [], users, [{ ...selected[0], id: "离职" }]), []);
});

test("人名里的括号、@ 和 Bot 名撞在一起时仍可选人，普通文字和邮箱不会误提及", () => {
  const users = [person, { id: "u2", name: "「编辑」" }, { id: "u3", name: "李 @编辑" }];
  for (const names of [
    bots,
    [...bots, { id: "b3", name: "「编辑」" }],
    [...bots, { id: "b4", name: "「" }],
  ]) {
    for (const user of users) {
      const text = memberMentionText(user, names, users);
      assert.deepEqual(resolveMentions(text, names, users), [
        { kind: "member", id: user.id, start: 0, end: text.length },
      ]);
      assert.deepEqual(findMentions(text, names), []);
    }
  }
  assert.deepEqual(resolveMentions("ops@编辑 @陌生人", bots, people), []);
});

test("刻意缩短姓名、伪造同名人或把另一个 Bot 藏在人名中都不能覆盖真实点名", () => {
  const fake = { kind: "member", id: person.id, start: 0, end: 3 } as const;
  assert.deepEqual(resolveMentions("@编辑部", bots, people, [fake]), [
    { kind: "bot", id: bot.id, start: 0, end: 4 },
  ]);
  const users = [{ id: "u", name: "张 @编辑" }];
  assert.deepEqual(resolveMentions("@张 @编辑", bots, users, [{ ...fake, id: "u", end: 6 }]), [
    { kind: "bot", id: article.id, start: 3, end: 6 },
  ]);
});

test("请求位置按去掉首尾空白后的 UTF-16 下标校验，拒绝重叠、倒序、越界和空区间", () => {
  const text = "😀 @小王 @编辑";
  const good = { kind: "member", id: other.id, start: 3, end: 6 };
  const next = { kind: "bot", id: article.id, start: 7, end: 10 };
  assert.deepEqual(
    sendMessageBodySchema.parse({ text: "  " + text + "  ", mentions: [good, next] }),
    {
      text,
      mentions: [good, next],
    },
  );
  for (const mentions of [
    [good, good],
    [next, good],
    [{ ...good, start: 2 }],
    [{ ...good, end: 4 }],
    [{ ...good, end: 20 }],
    [{ ...good, kind: "routine" }],
    [{ ...good, id: "" }],
    [{ ...good, start: 3.5 }],
  ])
    assert.equal(sendMessageBodySchema.safeParse({ text, mentions }).success, false);
});
