import assert from "node:assert/strict";
import { test } from "node:test";
import type { Chat, Message, Part } from "@minibot/protocol/api";
import {
  BURST_MAX,
  BURST_MS,
  firstParagraph,
  mentionsMe,
  NO_BURST,
  notifySupport,
  planNotice,
  rememberNotified,
  runNotice,
  secretNotice,
  SUMMARY_TAG,
  unreadTitle,
} from "./notify.ts";

const reply = (over: Partial<Message> = {}): Message => ({
  id: "m1",
  chatId: "c1",
  author: { kind: "bot", id: "b1" },
  createdAt: 1000,
  parts: [{ kind: "text", text: "磁盘用了 82%。\n\n明细如下" }],
  run: { id: "r1", status: "succeeded", startedAt: 1000, endedAt: 49_000 },
  ...over,
});

const chat = (id: string, unread: boolean): Chat => ({ id, kind: "group", name: id, unread });

const text = (t: string): Part => ({ kind: "text", text: t });

const content = (n: number) => ({ title: `Bot${n}`, body: "", tag: `t${n}`, chatId: `c${n}` });

test("浏览器能不能发通知：没有接口或不是安全上下文都算不支持", () => {
  assert.equal(notifySupport({ hasApi: false, secure: true }), "unsupported");
  assert.equal(
    notifySupport({ hasApi: true, secure: false, permission: "granted" }),
    "unsupported",
  );
  assert.equal(notifySupport({ hasApi: true, secure: true, permission: "denied" }), "denied");
  assert.equal(notifySupport({ hasApi: true, secure: true, permission: "default" }), "default");
  assert.equal(notifySupport({ hasApi: true, secure: true, permission: "granted" }), "granted");
});

test("标签页标题：有未读时前面写未读对话的条数", () => {
  assert.equal(unreadTitle("minibot", undefined), "minibot");
  assert.equal(unreadTitle("minibot", [chat("a", false)]), "minibot");
  assert.equal(
    unreadTitle("minibot", [chat("a", true), chat("b", false), chat("c", true)]),
    "(2) minibot",
  );
});

test("回复的第一段：跳过空段和代码块，去掉 Markdown 记号，最多 80 个字", () => {
  assert.equal(
    firstParagraph([text("\n\n## 结论\n磁盘 `/data` 满了\n\n后面")]),
    "结论 磁盘 /data 满了",
  );
  assert.equal(firstParagraph([text("```\nls\n```\n\n- 第一条")]), "第一条");
  assert.equal(
    firstParagraph([{ kind: "notice", text: "任务失败：机器断开" }]),
    "任务失败：机器断开",
  );
  assert.equal(firstParagraph([]), "");
  const long = "很".repeat(100);
  assert.equal(firstParagraph([text(long)]), `${"很".repeat(80)}…`);
});

test("任务结束的通知：标题是 Bot 的名称，内容是状态、耗时和回复的第一段", () => {
  assert.deepEqual(runNotice({ botName: "file-server", reply: reply() }), {
    title: "file-server",
    body: "已完成 · 48 秒\n磁盘用了 82%。",
    tag: "minibot-m1",
    chatId: "c1",
    focus: { messageId: "m1" },
  });
  const routine = runNotice({
    botName: "file-server",
    routineName: "每日巡检",
    reply: reply({
      parts: [],
      run: { id: "r", status: "failed", startedAt: 0, endedAt: 64_000 },
    }),
  });
  assert.equal(routine?.title, "file-server 的例行任务「每日巡检」");
  // 别的 Bot 的例行任务 @ 了它：写明例行任务是谁的。
  assert.equal(
    runNotice({ botName: "主机", routineName: "巡检", routineOwner: "db-01", reply: reply() })
      ?.title,
    "主机 · db-01 的例行任务「巡检」",
  );
  assert.equal(routine?.body, "执行失败 · 1 分 04 秒");
  assert.equal(
    runNotice({ botName: "主机", chatName: "值班", reply: reply() })?.title,
    "主机（值班）",
  );
  const stopped = reply({ run: { id: "r", status: "cancelled", startedAt: 0, endedAt: 12_000 } });
  assert.match(runNotice({ botName: "主机", reply: stopped })!.body, /^已停止 · 12 秒/);
  // 例行任务没能执行（机器离线），只有一条提示。
  const skipped = runNotice({
    botName: "主机",
    routineName: "巡检",
    reply: reply({ run: undefined, parts: [{ kind: "notice", text: "机器离线，未执行。" }] }),
  });
  assert.equal(skipped?.body, "未执行\n机器离线，未执行。");
  assert.equal(
    runNotice({
      botName: "主机",
      reply: reply({ run: { id: "r", status: "running", startedAt: 0 } }),
    }),
    undefined,
  );
});

test("凭证卡片的通知", () => {
  const notice = secretNotice({
    botName: "file-server",
    chatId: "c1",
    messageId: "m1",
    part: {
      kind: "secret",
      connectionId: "k1",
      connection: "github",
      name: "GITHUB_TOKEN",
      state: "waiting",
    },
  });
  assert.deepEqual(notice, {
    title: "file-server 要一个凭证",
    body: "连接「github」要 GITHUB_TOKEN，到对话里填写。",
    tag: "minibot-m1-k1-GITHUB_TOKEN",
    chatId: "c1",
    focus: { messageId: "m1", anchor: "secret-k1" },
  });
});

test("一下子来很多时：窗口里前几条单独弹，之后合成一条，窗口过去后重新计数", () => {
  let burst = NO_BURST;
  const shown: string[] = [];
  for (let i = 0; i < BURST_MAX + 2; i++) {
    const plan = planNotice(burst, content(i), 1_000_000 + i);
    burst = plan.next;
    shown.push(plan.show.tag);
  }
  assert.deepEqual(shown, ["t0", "t1", "t2", SUMMARY_TAG, SUMMARY_TAG]);
  const last = planNotice(burst, content(9), 1_000_010);
  assert.equal(last.show.body, "还有 3 条新的结果，最新一条：Bot9");
  assert.equal(last.show.chatId, "c9");
  assert.equal(planNotice(last.next, content(10), 1_000_000 + BURST_MS).show.tag, "t10");
});

test("同一个标记只通知一次，最多记 max 个", () => {
  assert.deepEqual(rememberNotified([], "a"), ["a"]);
  assert.equal(rememberNotified(["a"], "a"), undefined);
  assert.deepEqual(rememberNotified(["a", "b"], "c", 2), ["b", "c"]);
});

test("任务通知和对话共用结果，失败优先给出原因，等待凭证不能显示已完成", () => {
  const failure = reply({
    parts: [text("准备开始"), { kind: "notice", text: "任务失败：连接中断" }],
    run: { id: "r", status: "failed", startedAt: 0, endedAt: 2_000 },
  });
  assert.equal(runNotice({ botName: "助手", reply: failure })?.body, "执行失败 · 2 秒\n连接中断");
  const waiting = reply({
    parts: [
      { kind: "secret", connectionId: "c", connection: "wiki", name: "TOKEN", state: "waiting" },
    ],
  });
  assert.equal(runNotice({ botName: "助手", reply: waiting })?.body, "等待你的回复 · 48 秒");
});

test("免打扰时标题只计入有 @ 的对话", () => {
  const mutedChat: Chat = { kind: "group", id: "g", name: "群聊", unread: true, unreadCount: 5 };
  const prefs = new Map([["g", { muted: true }]]);
  assert.equal(unreadTitle("团队", [mutedChat], prefs), "团队");
  assert.equal(unreadTitle("团队", [{ ...mutedChat, mentioned: true }], prefs), "(1) 团队");
});

test("只有其他成员在正文里明确 @ 当前名称才提醒", () => {
  const me = { id: "me", name: "Anna", email: "anna@example.com" };
  const ping = (body: string, id = "other") =>
    mentionsMe(
      reply({ author: { kind: "member", id }, parts: [{ kind: "text", text: body }] }),
      me,
    );
  assert.equal(ping("@anna，看看"), true);
  assert.equal(ping("a@anna.com"), false);
  assert.equal(ping("@Anna-2"), false);
  assert.equal(ping("@Anna", "me"), false);
  assert.equal(mentionsMe(reply({ parts: [{ kind: "text", text: "@Anna" }] }), me), false);
});
