/** 用真实群聊接口控制接话模型的返回顺序，覆盖未选中、故障、并发插话和服务重启。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { jobSchema } from "@minibot/protocol";
import type { Bot, Chat, Message, MessagePage } from "@minibot/protocol/api";
import { eq, sql } from "drizzle-orm";
import { pendingGroupMessages, selectionUsage } from "#core/db/schema/index.ts";
import type { ShortText } from "#core/llm/short-text.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";

const usage = { input: 46, output: 4, cacheRead: 1, cacheWrite: 2 };
const path = (id: string) => "/api/chats/" + id + "/messages";
const numberOf = (text: string, bot: Bot) =>
  JSON.parse(text).candidates.find((candidate: { name: string }) => candidate.name === bot.name)
    .number;

function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { release, wait };
}

async function until(predicate: () => Promise<boolean>) {
  const limit = Date.now() + 5000;
  while (!(await predicate())) {
    if (Date.now() > limit) throw new Error("等待派发超时");
    await delay(10);
  }
}

describe("群消息与接话分开处理", { skip: skipWithoutDatabase }, () => {
  let app: TestDeps;
  let web: ReturnType<typeof testClient>;
  let runner: FakeSocket;
  const browser = new FakeSocket();
  // useTestDatabase 的清理也挂在本组的 after 上，先排好断开机器时的最后一次写库。
  after(async () => {
    await app.runs.closeGroups();
    runner.close();
    browser.close();
    app.routines.stop();
    await app.runs.settled();
    await app.persist.settled();
  });
  const data = useTestDatabase();
  let sales: Bot;
  let editor: Bot;
  let choose: ShortText;
  const questions: string[] = [];
  const jobs = () => runner.sent.filter((m) => m.type === "job").map((m) => jobSchema.parse(m));
  const send = async (id: string, text: string, clientMessageId?: string) => {
    const result = await web.post<Message>(path(id), { text, clientMessageId });
    assert.equal(result.status, 200, JSON.stringify(result.body));
    return result.body;
  };
  const history = async (id: string) => (await web.get<MessagePage>(path(id))).body.messages;
  const makeGroup = async () => {
    const created = await web.post<Chat>("/api/chats", {
      name: "上新",
      autoReply: true,
      memberBotIds: [sales.id, editor.id],
    });
    assert.equal(created.status, 200);
    return created.body.id;
  };
  const finished = (id: string) =>
    until(
      async () =>
        (
          await data.db
            .select()
            .from(pendingGroupMessages)
            .where(eq(pendingGroupMessages.messageId, id))
        ).length === 0,
    );
  const measured = (id: string) =>
    data.db.select().from(selectionUsage).where(eq(selectionUsage.messageId, id));
  const finish = async (jobId: string) => {
    runner.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text: "订单已核对" } });
    runner.receive({ type: "done", jobId, seq: 2, status: "succeeded" });
    await app.runs.settled();
  };
  before(async () => {
    app = await testDeps(data.db, {
      selectText: async (request) => {
        questions.push(request.text);
        return choose(request);
      },
    });
    runner = await joinRunner(app.hub);
    await app.persist.settled();
    web = testClient(app.http);
    const setup = await web.post("/api/setup", {
      name: "小林",
      email: "lin@example.com",
      password: "correct horse",
    });
    app.events.attach(
      browser.asWebSocket(),
      (await app.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/m" })).status, 200);
    sales = (
      await web.post<Bot>("/api/bots", { name: "销售", machineId: "m1", prompt: "核对订单" })
    ).body;
    editor = (
      await web.post<Bot>("/api/bots", { name: "编辑", machineId: "m1", prompt: "编辑文案" })
    ).body;
  });
  test("合法的空选项是闲聊，保留用量，无额外提示，断线重发不重复判断", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    const asked = questions.length;
    choose = async () => ({ text: "[]", usage });
    for (const text of ["@小林 看一下", "收到，谢谢", "小林，请稍等"])
      await finished((await send(id, text)).id);
    const token = randomUUID();
    const sent = await send(id, "我明天上午要外出", token);
    await finished(sent.id);
    assert.deepEqual(await send(id, "我明天上午要外出", token), sent);
    assert.equal(questions.length, asked + 1);
    assert.equal(jobs().length, start);
    assert.equal((await history(id)).length, 4);
    const rows = await measured(sent.id);
    assert.deepEqual(rows, [
      { ...usage, messageId: sent.id, modelRef: "faux/m", createdAt: rows[0]?.createdAt },
    ]);
  });

  test("同群按发送顺序接话，先广播成员消息，另一个群和单聊立即收到任务", async () => {
    const id = await makeGroup();
    const other = await makeGroup();
    const slow = gate();
    const selecting = gate();
    const start = jobs().length;
    choose = async ({ text }) => {
      selecting.release();
      await slow.wait;
      return { text: JSON.stringify([numberOf(text, sales)]), usage };
    };
    const token = randomUUID();
    const first = await send(id, "请帮我查订单", token);
    await selecting.wait;
    try {
      assert.ok(
        browser.sent.some((item) => item.type === "message" && item.message.id === first.id),
      );
      assert.deepEqual(await send(id, "请帮我查订单", token), first);
      const next = await send(id, "@销售 再查一下昨天");
      assert.deepEqual(
        (await history(id)).map((m) => m.id),
        [first.id, next.id],
      );
      await send(other, "@编辑 请改稿");
      await send(sales.chatId, "今天有几单");
      assert.deepEqual(
        jobs()
          .slice(start)
          .map((m) => m.bot.id),
        [editor.id, sales.id],
      );
      for (const job of jobs().slice(start)) await finish(job.jobId);
      slow.release();
      await finished(next.id);
      const selected = jobs().slice(start + 2);
      assert.deepEqual(
        selected.map((m) => m.bot.id),
        [sales.id],
      );
      assert.ok(
        runner.sent.some(
          (m) => m.type === "steer" && m.jobId === selected[0]!.jobId && m.messageId === next.id,
        ),
      );
      assert.equal((await measured(first.id)).length, 1);
      assert.equal((await measured(next.id)).length, 0);
      await finish(selected[0]!.jobId);
    } finally {
      slow.release();
    }
  });

  test("两项工作各派一次，不给已经接手的同事重复分派。短追问沿用上一位回答者", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    const asked = questions.length;
    choose = async ({ text }) => ({
      text: JSON.stringify([numberOf(text, sales), numberOf(text, editor)]),
    });
    await finished((await send(id, "核对库存并写公告")).id);
    const selected = jobs().slice(start);
    assert.deepEqual(
      selected.map((m) => m.bot.id),
      [sales.id, editor.id],
    );
    for (const job of selected) {
      assert.ok(!job.teammates?.length);
      await finish(job.jobId);
    }
    await finished((await send(id, "再短一点")).id);
    assert.equal(questions.length, asked + 1);
    assert.equal(jobs().at(-1)!.bot.id, editor.id);
    await finish(jobs().at(-1)!.jobId);
  });

  test("错误和非法选择只在原消息追加说明。已产生的用量仍记，原文持续可见", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    for (const fail of [false, true]) {
      choose = async () => {
        if (fail) throw new Error("上游私有故障");
        return { text: "[99]", usage };
      };
      const sent = await send(id, "查一下销量");
      await finished(sent.id);
      const saved = (await history(id)).at(-1)!;
      assert.equal(saved.id, sent.id);
      assert.deepEqual(saved.parts, [
        ...sent.parts,
        { kind: "notice", text: "自动接话暂时不可用。需要 Bot 处理时，请用 @ 点名。" },
      ]);
      assert.ok(
        browser.sent.some(
          (item) => item.type === "part" && item.messageId === sent.id && item.index === 1,
        ),
      );
      assert.equal((await measured(sent.id)).length, fail ? 0 : 1);
    }
    assert.equal(jobs().length, start);
  });

  test("设置修改后作废旧的选择，排队的消息也不再发送给模型", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    const asked = questions.length;
    const slow = gate();
    const selecting = gate();
    choose = async ({ text }) => {
      selecting.release();
      await slow.wait;
      return { text: JSON.stringify([numberOf(text, sales)]) };
    };
    const first = await send(id, "查一下今天的销量");
    await selecting.wait;
    const next = await send(id, "还要上个月的");
    try {
      assert.equal(
        (await web.patch("/api/chats/" + id, { memberBotIds: [editor.id] })).status,
        200,
      );
    } finally {
      slow.release();
    }
    await finished(next.id);
    assert.equal(questions.length, asked + 1);
    assert.equal(jobs().length, start);
    const messages = await history(id);
    assert.deepEqual(
      messages.map((m) => m.id),
      [first.id, next.id],
    );
    assert.ok(
      messages.every((m) => m.parts[1]?.kind === "notice" && m.parts[1].text.includes("已变更")),
    );
  });

  test("带设备的任务必须有明确的接收人，拒绝时不消耗消息", async () => {
    const id = await makeGroup();
    const result = await web.post(path(id), {
      text: "读取这份文件",
      deviceTargets: [{ deviceId: randomUUID(), capabilities: ["read"] }],
    });
    assert.deepEqual(
      [result.status, result.body],
      [400, { error: "使用设备时请指定接收任务的 Bot。" }],
    );
    assert.deepEqual(await history(id), []);
  });

  test("仅工作环境的要求不能作为插话沿用原任务的设备范围", async () => {
    const id = await makeGroup();
    await send(id, "@销售 核对本月订单");
    const active = jobs().at(-1)!;
    assert.equal(active.devices, true);
    const explicit = await web.post(path(id), { text: "@销售 不要使用设备", deviceTargets: [] });
    assert.equal(explicit.status, 409);
    choose = async ({ text }) => ({ text: JSON.stringify([numberOf(text, sales)]) });
    const result = await web.post<Message>(path(id), {
      text: "只用工作环境汇总本月订单",
      deviceTargets: [],
    });
    assert.equal(result.status, 200);
    await finished(result.body.id);
    const notice = (await history(id)).at(-1)!.parts[1];
    assert.ok(notice?.kind === "notice" && notice.text.includes("Bot 未执行"));
    assert.ok(!runner.sent.some((m) => m.type === "steer" && m.jobId === active.jobId));
    await finish(active.jobId);
    const next = await web.post<Message>(path(id), { text: "重新汇总本月订单", deviceTargets: [] });
    await finished(next.body.id);
    const limited = jobs().at(-1)!;
    assert.notEqual(limited.jobId, active.jobId);
    assert.ok(!limited.devices);
    await finish(limited.jobId);
  });

  test("等待接话期间只发给人的消息在下次追问补齐一次", async () => {
    const id = await makeGroup();
    const slow = gate();
    const selecting = gate();
    choose = async ({ text }) => {
      selecting.release();
      await slow.wait;
      return { text: JSON.stringify([numberOf(text, editor)]) };
    };
    const initial = await send(id, "写一段春季推广文案");
    await selecting.wait;
    try {
      await send(id, "@小林 预算三百元");
    } finally {
      slow.release();
    }
    await finished(initial.id);
    const first = jobs().at(-1)!;
    assert.doesNotMatch(first.prompt, /预算三百元/);
    await finish(first.jobId);
    await finished((await send(id, "@编辑 参考预算再写一段")).id);
    const second = jobs().at(-1)!;
    assert.equal(second.prompt.match(/预算三百元/g)?.length, 1);
    assert.doesNotMatch(second.prompt, /写一段春季推广文案/);
    await finish(second.jobId);
    await finished((await send(id, "@编辑 第三稿")).id);
    const third = jobs().at(-1)!;
    assert.doesNotMatch(third.prompt, /预算三百元/);
    await finish(third.jobId);
  });

  test("直接点名在原文提交后、第一位 Bot 执行前已有重启恢复标记", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    let pending!: Promise<Message>;
    await data.db.transaction(async (tx) => {
      await tx.execute(sql`lock table runs in share mode`);
      pending = send(id, "@销售 @编辑 核对订单");
      await until(async () =>
        browser.sent.some((item) => item.type === "message" && item.message.chatId === id),
      );
      const [member] = await history(id);
      assert.ok(member);
      const waiting = await tx
        .select()
        .from(pendingGroupMessages)
        .where(eq(pendingGroupMessages.messageId, member.id));
      assert.equal(waiting.length, 1);
      assert.equal(jobs().length, start);
    });
    const sent = await pending;
    await finished(sent.id);
    const dispatched = jobs().slice(start);
    assert.deepEqual(
      dispatched.map((m) => m.bot.id),
      [sales.id, editor.id],
    );
    for (const job of dispatched) await finish(job.jobId);
  });

  test("工作环境离线也能发群消息，恢复后在原位置重试", async () => {
    const id = await makeGroup();
    runner.close();
    await app.persist.settled();
    const sent = await send(id, "@销售 请查库存");
    const page = await history(id);
    assert.equal(page.length, 2);
    const last = page.at(-1)!;
    assert.equal(last.reference?.id, sent.id);
    assert.equal(last.parts[0]?.kind, "notice");
    runner = await joinRunner(app.hub);
    await app.persist.settled();
    assert.equal(
      (await web.post("/api/messages/" + last.id + "/retry", { runId: null })).status,
      200,
    );
    await finish(jobs().at(-1)!.jobId);
    assert.deepEqual(
      (await history(id)).map((m) => m.id),
      [sent.id, last.id],
    );
  });

  test("启动时清理上次未完成的接话标记，不重放已发任务", async () => {
    const id = await makeGroup();
    const sent = await send(id, "收到");
    await data.db.insert(pendingGroupMessages).values({ messageId: sent.id });
    const start = jobs().length;
    await app.runs.recover();
    await app.runs.recover();
    const [saved] = await history(id);
    assert.equal(saved?.parts.length, 2);
    assert.ok(saved?.parts[1]?.kind === "notice" && saved.parts[1].text.includes("重启"));
    assert.equal(jobs().length, start);
  });

  test("服务关闭能结束未响应的判断，不会丢掉排在后面的点名", async () => {
    const id = await makeGroup();
    const start = jobs().length;
    const selecting = gate();
    let signal: AbortSignal | undefined;
    choose = async (request) => {
      signal = request.signal;
      selecting.release();
      return new Promise(() => {});
    };
    await send(id, "帮我汇总");
    await selecting.wait;
    await send(id, "@编辑 核对数字");
    await app.runs.closeGroups();
    assert.ok(signal?.aborted);
    assert.equal(jobs().length, start);
    assert.ok(
      (await history(id)).every(
        (m) => m.parts[1]?.kind === "notice" && m.parts[1].text.includes("中断"),
      ),
    );
    assert.deepEqual(await data.db.select().from(pendingGroupMessages), []);
  });
});
