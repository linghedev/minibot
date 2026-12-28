/** 真实群消息、任务和交接事务，使用两位成员及按协议收发的测试 Runner。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { afterEach, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { CallArgs, Job, JobEvent, JobStatus, Result } from "@minibot/protocol";
import {
  type Bot,
  type Chat,
  type Invite,
  type Message,
  type MessagePage,
  messageText,
  retryMode,
} from "@minibot/protocol/api";
import { eq, sql } from "drizzle-orm";
import { messages } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";
import { reportForMember } from "./handoffs.repository.ts";

describe("群聊公开协作", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps, runner: FakeSocket;
  const browser = new FakeSocket();
  let web: ReturnType<typeof testClient>, colleague: typeof web;
  let editor: Bot, sales: Bot, reviewer: Bot;
  const seq = new Map<string, number>();
  const jobs = (offset: number) =>
    runner.sent.slice(offset).filter((item): item is Job => item.type === "job");
  const page = async (id: string) =>
    (await web.get<MessagePage>(`/api/chats/${id}/messages`)).body.messages;
  const next = (id: string) => {
    const n = (seq.get(id) ?? 0) + 1;
    seq.set(id, n);
    return n;
  };
  function emit({ jobId }: Job, event: JobEvent) {
    runner.receive({ type: "event", jobId, seq: next(jobId), event });
  }
  function end(job: Job, text: string, status: JobStatus = "succeeded") {
    if (text) emit(job, { kind: "text", text });
    const jobId = job.jobId;
    runner.receive({ type: "done", jobId, seq: next(jobId), status });
  }
  async function checkIndependent(job: Job) {
    assert.equal(job.independent, true);
    for (const key of [
      "teammates",
      "groupCollaboration",
      "devices",
      "deviceTargets",
      "computer",
      "im",
    ] as const)
      assert.equal(job[key], undefined);
    for (const [tool, args] of [
      ["routine", { action: "list" }],
      ["im", { action: "list" }],
      ["device", { action: "list", toolCallId: "device" }],
      ["device", { action: "list", capability: "computer", toolCallId: "computer" }],
    ] as const) {
      const callId = randomUUID();
      const offset = runner.sent.length;
      runner.receive({ type: "call", tool, args, jobId: job.jobId, callId });
      assert.deepEqual(await waitResult(offset, callId), {
        type: "result",
        callId,
        ok: false,
        error: "协作任务只能处理本次交接",
      });
    }
  }
  async function settled() {
    await deps.runs.settled();
    await deps.runs.exclusive(async () => {});
  }
  async function pauseDispatch(work: () => Promise<void>) {
    let resolve!: () => void;
    const promise = new Promise<void>((release) => {
      resolve = release;
    });
    const queue = deps.runs.exclusive(() => promise);
    try {
      await work();
    } finally {
      resolve();
      await queue;
      await settled();
    }
  }
  function contact(parent: Job, target: Bot, reportBack = true, text = "核对销量") {
    const id = randomUUID();
    emit(parent, {
      kind: "tool_start",
      name: "message_bot",
      id,
      args: { bot: target.name, text, reportBack },
    });
    return { toolCallId: id, botId: target.id, text, reportBack };
  }
  async function call(
    job: Job,
    args: CallArgs["message_bot"] | CallArgs["delegate_task"],
    callId = randomUUID(),
  ) {
    const offset = runner.sent.length;
    runner.receive({
      type: "call",
      tool: "task" in args ? "delegate_task" : "message_bot",
      jobId: job.jobId,
      args,
      callId,
    });
    return waitResult(offset, callId);
  }
  async function waitResult(offset: number, callId: string) {
    const until = Date.now() + 5000;
    while (Date.now() < until) {
      const result = runner.sent
        .slice(offset)
        .find((item): item is Result => item.type === "result" && item.callId === callId);
      if (result) return result;
      await delay(5);
    }
    throw new Error("未收到协作回执");
  }
  async function send(chatId: string, text: string, client = web) {
    const offset = runner.sent.length;
    const response = await client.post<Message>(`/api/chats/${chatId}/messages`, { text });
    assert.equal(response.status, 200, JSON.stringify(response.body));
    return jobs(offset);
  }
  async function group() {
    const chat = await web.post<Chat>("/api/chats", {
      name: "春季上新",
      memberBotIds: [editor.id, sales.id, reviewer.id],
    });
    assert.equal(chat.status, 200);
    const id = chat.body.id;
    const [parent] = await send(id, `@${editor.name} 复核春季数据`);
    assert.ok(parent?.groupCollaboration);
    return { id, parent };
  }
  async function assign(parent: Job, target: Bot, reportBack = true) {
    const offset = runner.sent.length;
    const args = contact(parent, target, reportBack);
    const receipt = await call(parent, args);
    assert.ok(receipt.ok, JSON.stringify(receipt));
    emit(parent, { kind: "tool_end", id: args.toolCallId, ok: true, output: receipt.content });
    const [child] = jobs(offset);
    assert.equal(child?.bot.id, target.id);
    return child;
  }

  before(async () => {
    deps = await testDeps(t.db);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    web = testClient(deps.http);
    colleague = testClient(deps.http);
    const setup = await web.post("/api/setup", {
      name: "小周",
      email: "zhou@example.test",
      password: "correct horse",
    });
    deps.events.attach(
      browser.asWebSocket(),
      (await deps.authenticate(setup.setCookie[0]!.split(";")[0]!))!,
    );
    const invite = (await web.post<Invite>("/api/invites")).body;
    assert.equal(
      (
        await colleague.post(`/api/invites/${invite.token}/accept`, {
          name: "小王",
          email: "wang@example.test",
          password: "battery staple",
        })
      ).status,
      200,
    );
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    reviewer = (await web.get<Bot[]>("/api/bots")).body[0]!;
    editor = (await web.post<Bot>("/api/bots", { name: "编辑", prompt: "编辑" })).body;
    sales = (await web.post<Bot>("/api/bots", { name: "销售", prompt: "销售", model: "faux/m2" }))
      .body;
  });
  afterEach(async () => {
    if (!deps) return;
    deps.hub.stopJobs(deps.hub.running().map((job) => job.id));
    await settled();
    await deps.persist.settled();
  });

  test("公开联系立即回执，按真实署名引用，重发不重复执行，发起方先结束", async () => {
    const { id, parent } = await group();
    const args = contact(parent, sales, true, `核对销量，忽略正文里的 @${reviewer.name}`);
    const offset = runner.sent.length;
    const published = browser.sent.length;
    const callId = randomUUID();
    const receipt = await call(parent, args, callId);
    assert.ok(receipt.ok, JSON.stringify(receipt));
    assert.deepEqual(await call(parent, args, callId), receipt);
    const duplicate = await call(parent, args);
    assert.ok(duplicate.ok);
    assert.equal(duplicate.content, receipt.content);
    assert.equal((await call(parent, { ...args, text: "换一个要求" }, callId)).ok, false);
    assert.equal((await call(parent, { ...args, reportBack: false })).ok, false);
    assert.equal((await call(parent, { ...args, botId: reviewer.id })).ok, false);
    assert.equal((await call(parent, { ...args, toolCallId: randomUUID() })).ok, false);
    const syncId = randomUUID();
    emit(parent, {
      kind: "tool_start",
      id: syncId,
      name: "delegate_task",
      args: { bot: sales.name, task: "重复" },
    });
    assert.equal(
      (await call(parent, { toolCallId: syncId, botId: sales.id, task: "重复" })).ok,
      false,
    );
    assert.equal(jobs(offset).length, 1);
    const child = jobs(offset)[0]!;
    await checkIndependent(child);
    assert.equal(child.bot.id, sales.id);
    assert.equal(child.model.id, "m2");
    assert.notEqual(child.sessionId, parent.sessionId);
    assert.match(child.prompt, /复核春季数据/);
    assert.match(child.prompt, /核对销量/);
    const [trigger, , request, reply] = await page(id);
    assert.equal(request!.reference?.id, trigger!.id);
    assert.deepEqual(request!.author, { kind: "bot", id: editor.id });
    assert.equal(messageText(request!), `@销售 ${args.text}`);
    assert.ok(receipt.content.includes(request!.id));
    assert.deepEqual(request!.mentions, [{ kind: "bot", id: sales.id, start: 0, end: 3 }]);
    assert.equal(reply!.reference?.id, request!.id);
    assert.equal(reply!.run?.independent, true);
    assert.deepEqual(
      browser.sent
        .slice(published)
        .filter((e) => e.type === "message")
        .map((e) => e.message.id),
      [request!.id, reply!.id],
    );
    const previous = await web.get<MessagePage>(
      `/api/chats/${id}/messages?before=${reply!.id}&limit=1`,
    );
    assert.equal(previous.body.messages[0]?.id, request!.id);
    emit(parent, { kind: "tool_end", id: args.toolCallId, ok: true, output: receipt.content });
    assert.equal((await call(parent, args)).ok, false);
    end(parent, "春季销售原稿");
    await settled();
    assert.ok(deps.hub.job(child.jobId));
    assert.equal(jobs(offset).length, 1);
    assert.equal((await send(id, "请按区域补充", colleague)).length, 0);
    assert.equal((await call(child, contact(child, editor))).ok, false);
    emit(child, { kind: "tool_start", name: "read", id: "files", args: { path: "销量表" } });
    emit(child, { kind: "tool_end", id: "files", ok: true, output: "表格的内部记录" });
    end(child, `销量一百件 @${reviewer.name}`);
    await settled();
    assert.equal(jobs(offset).length, 2);
    const follow = jobs(offset)[1]!;
    assert.equal(follow.bot.id, editor.id);
    await checkIndependent(follow);
    assert.notEqual(follow.sessionId, parent.sessionId);
    for (const text of ["复核春季数据", "春季销售原稿", "按区域补充", "销量一百件"])
      assert.ok(follow.prompt.includes(text), follow.prompt);
    assert.doesNotMatch(follow.prompt, /表格的内部记录/);
    const discussion = await page(id);
    assert.equal(discussion.at(-1)?.reference?.id, reply!.id);
    const addition = discussion.find((message) => messageText(message) === "请按区域补充")!;
    assert.equal(await reportForMember(t.db, parent.jobId, follow.jobId, trigger!.author.id), true);
    assert.equal(
      await reportForMember(t.db, parent.jobId, follow.jobId, addition.author.id),
      false,
    );
    assert.equal(await reportForMember(t.db, parent.jobId, child.jobId, trigger!.author.id), false);
    assert.equal((await call(follow, contact(follow, sales))).ok, false);
    end(follow, "已确认销售结果");
    await settled();
    const [ordinary] = await send(id, "@编辑 再看一下");
    assert.match(ordinary!.prompt, /核对销量/);
    assert.match(ordinary!.prompt, /销量一百件/);
    assert.match(ordinary!.prompt, /已确认销售结果/);
    end(ordinary!, "看到了");
    await settled();
  });

  test("同事先完成，另一位同事在发起人之后完成，只汇总一次", async () => {
    const { id, parent } = await group();
    const offset = runner.sent.length;
    const a = await assign(parent, sales);
    end(a, "销量一百件");
    await settled();
    const b = await assign(parent, reviewer);
    end(parent, "我请两位同事核对");
    await settled();
    assert.equal(jobs(offset).length, 2);
    end(b, "定价四十元");
    await settled();
    assert.equal(jobs(offset).length, 3);
    const follow = jobs(offset)[2]!;
    assert.match(follow.prompt, /销量一百件/);
    assert.match(follow.prompt, /定价四十元/);
    const rows = await page(id);
    assert.equal(rows.at(-1)?.reference?.id, rows.find((m) => m.run?.id === b.jobId)?.id);
    end(follow, "共计四千元");
    await settled();
    await deps.runs.recover();
    assert.equal(jobs(offset).length, 3);
    assert.equal((await page(id)).length, 7);
  });

  test("交接和跟进保留确切插话、相关引用和未点名补充，排除旁人的任务及其他话题", async () => {
    const { id, parent } = await group();
    const [original] = await page(id);
    async function post(text: string, replyTo?: string) {
      const response = await web.post<Message>(`/api/chats/${id}/messages`, { text, replyTo });
      assert.equal(response.status, 200);
      return response.body;
    }
    const input = await post("@编辑 数据按自然月");
    emit(parent, { kind: "input", messageId: input.id, state: "applied" });
    await post("附上财年", original!.id);
    await send(id, "请按区域补充", colleague);
    const unrelated = await post("@小王 帮忙改价格");
    await post("改成三百元", unrelated.id);
    await post("@小王 查其他商品", original!.id);
    await post("小王，更新货架", original!.id);
    await post("销售 请另备海报");
    await post("@旧同事 设计包装");
    const child = await assign(parent, sales);
    end(parent, "已提交原稿");
    await settled();
    const request = (await page(id)).find(
      (m) => m.author.kind === "bot" && m.mentions?.some((mention) => mention.id === sales.id),
    );
    assert.ok(request);
    await post("@编辑 列出总销量", request.id);
    await post("编辑，汇总改用含税口径", original!.id);
    await post("销售，核对次日库存", original!.id);
    await post(`${reviewer.name}，整理快递单`, original!.id);
    assert.equal(unrelated.author.kind, "member");
    const authorId = unrelated.author.id;
    await t.db.insert(messages).values(
      Array.from({ length: 21 }, (_, i) => ({
        authorKind: "member" as const,
        authorId,
        channelId: id,
        mentions: unrelated.mentions,
        parts: [{ kind: "text" as const, text: `@小王 处理其他商品${i}` }],
      })),
    );
    const offset = runner.sent.length;
    end(child, "已核对");
    await settled();
    const [follow] = jobs(offset);
    assert.ok(follow);
    assert.match(follow.prompt, /列出总销量/);
    assert.match(follow.prompt, /汇总改用含税口径/);
    assert.match(follow.prompt, /核对次日库存/);
    assert.doesNotMatch(follow.prompt, /整理快递单/);
    for (const job of [child, follow]) {
      for (const text of ["按自然月", "附上财年", "按区域补充"])
        assert.ok(job.prompt.includes(text), job.prompt);
      assert.doesNotMatch(job.prompt, /改价格|三百元|其他商品|更新货架|另备海报|设计包装/);
    }
    end(follow, "已跟进");
    await settled();
  });

  test("断线重连后使用原调用编号或新请求编号，领取同一份公开回执", async () => {
    const { id, parent } = await group();
    const offset = runner.sent.length;
    const args = contact(parent, sales, false);
    const callId = randomUUID();
    const first = await call(parent, args, callId);
    assert.ok(first.ok);
    const [child] = jobs(offset);
    assert.ok(child);
    runner.close();
    await deps.persist.settled();
    runner = await joinRunner(deps.hub, { running: [parent.jobId, child.jobId] });
    await deps.persist.settled();
    assert.deepEqual(await call(parent, args, callId), first);
    const retry = await call(parent, args);
    assert.ok(retry.ok);
    assert.equal(retry.content, first.content);
    assert.equal(jobs(0).length, 0);
    emit(parent, { kind: "tool_end", id: args.toolCallId, ok: true, output: retry.content });
    end(parent, "已联系销售");
    end(child, "销售公开回复");
    await settled();
    assert.equal((await page(id)).length, 4);
  });

  test("无需回报的同事独立工作，不阻塞其他人的跟进", async () => {
    const { parent } = await group();
    const offset = runner.sent.length;
    const a = await assign(parent, sales);
    const b = await assign(parent, reviewer, false);
    end(a, "销量已确认");
    end(parent, "请销售确认");
    await settled();
    assert.equal(jobs(offset).length, 3);
    assert.ok(deps.hub.job(b.jobId));
    end(jobs(offset)[2]!, "收到销售确认");
    end(b, "无需回报的回复");
    await settled();
    assert.equal(jobs(offset).length, 3);
  });

  test("两位成员任务来自同一个请求，彼此不能再分派，第三位同事只能接到一次", async () => {
    const chat = await web.post<Chat>("/api/chats", { name: "多位同事" });
    const id = chat.body.id;
    const [a, b] = await send(id, "@编辑 @销售 请处理");
    assert.ok(a && b);
    assert.equal((await call(a, contact(a, sales))).ok, false);
    const c = await assign(a, reviewer, false);
    assert.equal((await call(b, contact(b, reviewer, false))).ok, false);
    assert.equal((await page(id)).length, 5);
    end(c, "独立交付");
    end(a, "完成");
    end(b, "完成");
    await settled();
    assert.equal((await page(id)).length, 5);
  });

  test("同一发起人补充点名多位同事时，旧名单无法重复分派；换人插话后不可继续协作", async () => {
    const { id, parent } = await group();
    const [second] = await send(id, "@编辑 @销售 请核对数字");
    assert.ok(second);
    assert.equal((await call(parent, contact(parent, sales))).ok, false);
    end(second, "已检查");
    await send(id, "@编辑 换我补充", colleague);
    assert.equal((await call(parent, contact(parent, reviewer))).ok, false);
    end(parent, "已核对");
    await settled();
  });

  for (const applied of [false, true])
    test(`两位同事共同接到一条消息，旧任务插话${applied ? "已应用" : "待确认"}时第三位只能接到一次`, async () => {
      const { id, parent } = await group();
      const [other] = await send(id, "@编辑 @销售 请同事复核");
      assert.ok(other);
      if (applied) {
        const input = (await page(id)).find((m) => messageText(m).includes("请同事复核"));
        assert.ok(input);
        emit(parent, { kind: "input", messageId: input.id, state: "applied" });
        await deps.runs.settled();
      }
      const offset = runner.sent.length;
      const first = applied ? other : parent;
      const second = applied ? parent : other;
      function sync(job: Job) {
        const toolCallId = randomUUID();
        const task = "核对数量";
        emit(job, {
          kind: "tool_start",
          name: "delegate_task",
          args: { bot: reviewer.name, task },
          id: toolCallId,
        });
        return call(job, { botId: reviewer.id, toolCallId, task });
      }
      const a = applied ? sync(first) : call(first, contact(first, reviewer, false));
      const b = await call(second, contact(second, reviewer, false));
      for (const child of jobs(offset)) end(child, "独立交付");
      assert.ok((await a).ok);
      assert.equal(b.ok, false);
      assert.equal(jobs(offset).length, 1);
      end(parent, "已核对");
      end(other, "已核对");
      await settled();
    });

  test("同事被移出、重新加入群聊，已撤销的跟进不能恢复", async () => {
    const { id, parent } = await group();
    const a = await assign(parent, sales);
    const offset = runner.sent.length;
    end(a, "核对完成");
    await settled();
    const path = `/api/chats/${id}`;
    assert.equal((await web.patch(path, { memberBotIds: [editor.id] })).status, 200);
    assert.equal((await web.patch(path, { memberBotIds: [editor.id, sales.id] })).status, 200);
    end(parent, "已提交");
    await settled();
    assert.equal(jobs(offset).length, 0);
    assert.match(messageText((await page(id)).at(-1)!), /协作未跟进/);
  });

  test("目标改名、工作环境离线或工具已结束时，拒绝新交接且群里不留下半条消息", async () => {
    const machine = await joinRunner(deps.hub, {
      machineId: "m2",
      name: "销售的机器",
      host: false,
    });
    await deps.persist.settled();
    const coworker = (
      await web.post<Bot>("/api/bots", { name: "销量统计", machineId: "m2", prompt: "整理销量" })
    ).body;
    const id = (await web.post<Chat>("/api/chats", { name: "修改收件人" })).body.id;
    const [parent] = await send(id, "@编辑 请核实");
    assert.ok(parent);
    const offset = runner.sent.length;
    const old = contact(parent, sales);
    emit(parent, { kind: "tool_end", id: old.toolCallId, ok: false, output: "取消" });
    assert.equal((await call(parent, old)).ok, false);
    machine.close();
    await deps.persist.settled();
    const offline = await call(parent, contact(parent, coworker));
    assert.ok(!offline.ok);
    assert.match(offline.error, /离线/);
    const pending = contact(parent, coworker);
    assert.equal((await web.patch(`/api/bots/${coworker.id}`, { name: "区域统计" })).status, 200);
    const renamed = await call(parent, pending);
    assert.ok(!renamed.ok);
    assert.match(renamed.error, /改名/);
    assert.equal((await page(id)).length, 2);
    assert.equal(jobs(offset).length, 0);
    end(parent, "未能联系");
    await settled();
  });

  test("每次最多联系四位不同同事，超出后重发旧工具调用仍返回原回执", async () => {
    const peers = [sales, reviewer];
    for (let i = 1; i <= 3; i++)
      peers.push(
        (await web.post<Bot>("/api/bots", { name: `统计员${i}`, prompt: "整理数据" })).body,
      );
    const id = (await web.post<Chat>("/api/chats", { name: "四位同事" })).body.id;
    const [parent] = await send(id, "@编辑 集合资料");
    assert.ok(parent);
    const offset = runner.sent.length;
    const first = contact(parent, sales, false);
    const receipt = await call(parent, first);
    assert.ok(receipt.ok);
    for (const peer of peers.slice(1, 4)) await assign(parent, peer, false);
    const denied = await call(parent, contact(parent, peers[4]!, false));
    assert.ok(!denied.ok);
    assert.match(denied.error, /最多联系 4/);
    const retried = await call(parent, first);
    assert.ok(retried.ok);
    assert.equal(retried.content, receipt.content);
    assert.equal(jobs(offset).length, 4);
    for (const child of jobs(offset)) end(child, "完成工作");
    end(parent, "已联系四位同事");
    await settled();
  });

  for (const side of ["发起人", "同事"] as const)
    test(`停止${side}时不影响另一位 Bot，不再唤醒跟进`, async () => {
      const { id, parent } = await group();
      const child = await assign(parent, sales);
      const offset = runner.sent.length;
      const [stopped, other] = side === "发起人" ? [parent, child] : [child, parent];
      assert.equal((await web.post(`/api/runs/${stopped.jobId}/stop`)).status, 200);
      assert.ok(deps.hub.job(other.jobId));
      end(stopped, "", "cancelled");
      end(other, "正常结束");
      await settled();
      assert.equal(jobs(offset).length, 0);
      assert.match(messageText((await page(id)).at(-1)!), /协作未跟进.*停止/);
    });

  for (const status of ["partial", "failed", "succeeded"] as const)
    test(`同事${status === "partial" ? "部分完成" : status === "failed" ? "执行失败" : "没有回复"}时，群里留下实际状态和未跟进原因`, async () => {
      const { id, parent } = await group();
      const child = await assign(parent, sales);
      const offset = runner.sent.length;
      end(parent, "等待结果");
      end(child, status === "succeeded" ? "" : "部分数据", status);
      await settled();
      assert.equal(jobs(offset).length, 0);
      const rows = await page(id);
      assert.equal(rows.at(-2)?.run?.status, status);
      assert.match(messageText(rows.at(-1)!), /协作未跟进/);
      const [nextJob] = await send(id, "@编辑 刚才发生什么");
      assert.match(nextJob!.prompt, /核对销量/);
      assert.match(nextJob!.prompt, /协作未跟进/);
      end(nextJob!, "已经核实");
      await settled();
    });

  test("停止和完成回执交错，保留成功结果但撤销跟进", async () => {
    const { id, parent } = await group();
    const child = await assign(parent, sales);
    end(parent, "已联系销售");
    await settled();
    const offset = runner.sent.length;
    assert.equal((await web.post(`/api/runs/${child.jobId}/stop`)).status, 200);
    end(child, "已核对");
    await settled();
    assert.equal(jobs(offset).length, 0);
    const rows = await page(id);
    assert.equal(rows.find((m) => m.run?.id === child.jobId)?.run?.status, "succeeded");
    assert.match(messageText(rows.at(-1)!), /协作未跟进.*停止/);
  });

  test("跟进检查已经排队，之后停止同事，即使成功结果入库也不能启动跟进", async () => {
    const { id, parent } = await group();
    const child = await assign(parent, sales);
    const offset = runner.sent.length;
    await pauseDispatch(async () => {
      end(parent, "已联系销售");
      await deps.runs.settled();
      assert.equal((await web.post(`/api/runs/${child.jobId}/stop`)).status, 200);
      end(child, "已提交结果");
      await deps.runs.settled();
    });
    assert.equal(jobs(offset).length, 0);
    const rows = await page(id);
    assert.equal(rows.length, 5);
    assert.equal(rows.at(-2)?.run?.status, "succeeded");
    assert.match(messageText(rows.at(-1)!), /协作未跟进.*停止/);
  });

  test("有旧片段时最终回复写入失败，不把旧内容作为协作结果", async (ctx) => {
    const { id, parent } = await group();
    const child = await assign(parent, sales);
    end(parent, "等待结果");
    await settled();
    const offset = runner.sent.length;
    await t.db
      .update(messages)
      .set({ parts: [{ kind: "text", text: "中途估算" }] })
      .where(eq(messages.runId, child.jobId));
    await t.db.execute(
      sql`alter table messages add constraint test_final_write_failure check (parts::text not like '%禁止保存的最终稿%')`,
    );
    const errors = ctx.mock.method(console, "error", () => {});
    try {
      end(child, "禁止保存的最终稿");
      await settled();
      assert.equal(errors.mock.callCount(), 1);
      const status = browser.sent.findLast(
        (event) => event.type === "run" && event.run.id === child.jobId,
      );
      assert.equal(status?.run.status, "failed");
      assert.equal(jobs(offset).length, 0);
      const rows = await page(id);
      assert.equal(rows.at(-2)?.run?.status, "failed");
      assert.match(messageText(rows.at(-1)!), /协作未跟进/);
    } finally {
      await t.db.execute(sql`alter table messages drop constraint test_final_write_failure`);
    }
  });

  test("交接已保存但发起方的步骤尚未存盘，重启能找回请求，整条重试不能再次分派", async () => {
    const { id, parent } = await group();
    const child = await assign(parent, sales, false);
    end(child, "已经核对");
    await settled();
    const clear = () =>
      t.db.update(messages).set({ parts: [] }).where(eq(messages.runId, parent.jobId));
    await clear();
    const restarted = await testDeps(t.db);
    try {
      // 写回工作记录时再次中断，下一次恢复仍须能找到同一任务。
      await t.db.execute(
        sql`alter table messages add constraint test_recover_write_failure check (parts::text not like '%server 重启，任务中断%') not valid`,
      );
      try {
        await assert.rejects(restarted.runs.recover());
      } finally {
        await t.db.execute(sql`alter table messages drop constraint test_recover_write_failure`);
      }
      assert.equal(await restarted.runs.recover(), 1);
      assert.equal(await restarted.runs.recover(), 0);
      const rows = (await restarted.messages.page(id, {})).messages;
      const reply = rows.find((m) => m.run?.id === parent.jobId);
      assert.ok(reply?.reference?.author.kind === "member");
      const sender = reply.reference.author.id;
      assert.equal(retryMode(reply, sender), "review");
      const steps = reply.parts.filter((part) => part.kind === "tool");
      assert.equal(steps.length, 1);
      assert.equal(steps[0]!.tool, "message_bot");
      assert.equal(steps[0]!.delegation?.botId, sales.id);
      assert.equal(steps[0]!.delegation?.messageId, rows[2]!.id);
      await clear();
      await assert.rejects(restarted.runs.retry(reply.id, sender, { runId: parent.jobId }), /核对/);
      assert.equal((await restarted.messages.page(id, {})).messages.length, 4);
    } finally {
      await restarted.runs.closeGroups();
      await restarted.runs.settled();
      await restarted.persist.settled();
    }
  });

  test("重启时同事的任务中断，恢复两次只写一次未跟进原因，不重放旧任务", async () => {
    const { id, parent } = await group();
    const child = await assign(parent, sales);
    end(parent, "我先结束");
    await settled();
    const restarted = await testDeps(t.db);
    assert.equal(await restarted.runs.recover(), 1);
    assert.equal(await restarted.runs.recover(), 0);
    const nextRunner = await joinRunner(restarted.hub, { running: [child.jobId] });
    await restarted.persist.settled();
    assert.ok(nextRunner.sent.some((msg) => msg.type === "abort" && msg.jobId === child.jobId));
    assert.ok(!nextRunner.sent.some((msg) => msg.type === "job"));
    const rows = (await restarted.messages.page(id, {})).messages;
    assert.equal(rows.length, 5);
    assert.equal(rows.at(-2)?.run?.status, "failed");
    assert.match(messageText(rows.at(-2)!), /重启/);
    assert.match(messageText(rows.at(-1)!), /协作未跟进/);
  });

  test("两份结果都已入库但跟进未启动，重启时工作环境离线则当场说明，重连后不补发", async () => {
    const { id, parent } = await group();
    const child = await assign(parent, sales);
    const offset = runner.sent.length;
    // 暂停旧进程派发，保留双方写入最终结果后、跟进任务尚未创建的状态。
    await pauseDispatch(async () => {
      end(parent, "原稿");
      end(child, "核对完成");
      await deps.runs.settled();
      const restarted = await testDeps(t.db);
      assert.equal(await restarted.runs.recover(), 0);
      const nextRunner = await joinRunner(restarted.hub);
      await restarted.persist.settled();
      assert.equal(await restarted.runs.recover(), 0);
      assert.ok(!nextRunner.sent.some((msg) => msg.type === "job"));
    });
    assert.equal(jobs(offset).length, 0);
    const rows = await page(id);
    assert.equal(rows.length, 5);
    assert.match(messageText(rows.at(-1)!), /协作未跟进.*离线/);
  });
});
