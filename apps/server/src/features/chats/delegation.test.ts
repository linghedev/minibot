// 从成员消息到真实的派发和写库，只有网络连接和模型用测试替身。分派执行期间也能处理变更与停止。
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import type { Job, JobEvent } from "@minibot/protocol";
import type { BoardTask, SavedWorkflow, Bot, Chat, MessagePage } from "@minibot/protocol/api";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner, type FakeSocket } from "#testing/runner.ts";

async function wait<T>(read: () => T | undefined): Promise<T> {
  const until = Date.now() + 4000;
  while (true) {
    const value = read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < until, "分派超时");
    await delay(10);
  }
}

describe("同一对话内的 Bot 协作", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  let deps: TestDeps;
  let web: ReturnType<typeof testClient>;
  let runner: FakeSocket;
  let lead: Bot, writer: Bot, reviewer: Bot;
  const seq = new Map<string, number>();
  before(async () => {
    deps = await testDeps(t.db);
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    web = testClient(deps.http);
    await web.post("/api/setup", {
      name: "主持人",
      email: "lead@example.test",
      password: "correct horse",
    });
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    lead = (await web.get<Bot[]>("/api/bots")).body[0]!;
    writer = (await web.post<Bot>("/api/bots", { name: "撰稿", prompt: "写作", model: "faux/m2" }))
      .body;
    reviewer = (await web.post<Bot>("/api/bots", { name: "复核", prompt: "复核" })).body;
  });
  after(async () => {
    if (!deps) return;
    deps.hub.stopJobs(deps.hub.running().map((job) => job.id));
    await deps.runs.settled();
    await deps.persist.settled();
  });

  async function group() {
    const reply = await web.post<Chat>("/api/chats", {
      name: "策划",
      leadBotId: lead.id,
      memberBotIds: [lead.id, writer.id],
    });
    assert.equal(reply.status, 200);
    return reply.body.id;
  }
  async function send(id: string, text: string) {
    const at = runner.sent.length;
    const reply = await web.post("/api/chats/" + id + "/messages", { text });
    assert.equal(reply.status, 200, JSON.stringify(reply.body));
    const jobs = runner.sent.slice(at).filter((m): m is Job => m.type === "job");
    assert.ok(jobs.length);
    return jobs;
  }
  const next = (jobId: string) => {
    const n = (seq.get(jobId) ?? 0) + 1;
    seq.set(jobId, n);
    return n;
  };
  function emit(jobId: string, event: JobEvent) {
    runner.receive({ type: "event", jobId, seq: next(jobId), event });
  }
  function finish(jobId: string, text: string) {
    if (text) emit(jobId, { kind: "text", text });
    runner.receive({
      type: "done",
      jobId,
      seq: next(jobId),
      status: text ? "succeeded" : "cancelled",
    });
  }
  function begin(job: Job, target: Bot, task: string) {
    const id = randomUUID();
    emit(job.jobId, {
      kind: "tool_start",
      name: "delegate_task",
      args: { bot: target.name, task },
      id,
    });
    return { toolCallId: id, botId: target.id, task };
  }
  function call(job: Job, args: ReturnType<typeof begin>) {
    const callId = randomUUID();
    runner.receive({ type: "call", tool: "delegate_task", callId, jobId: job.jobId, args });
    return () => wait(() => runner.sent.find((m) => m.type === "result" && m.callId === callId));
  }

  test("群负责人只分派给群成员，同事使用独立会话和自己的模型，工具重发只执行一次", async () => {
    const chat = await group();
    const parent = (await send(chat, "请协作，原消息不应转发"))[0]!;
    assert.equal(parent.computer, undefined);
    assert.deepEqual(parent.teammates, [{ id: writer.id, name: writer.name }]);
    const task = "写出读书会的三项安排";
    const args = begin(parent, writer, task);
    const offset = runner.sent.length;
    const first = call(parent, args);
    const duplicate = call(parent, args);
    const children = () => runner.sent.slice(offset).filter((m): m is Job => m.type === "job");
    const child = await wait(() => children()[0]);
    assert.equal(child.bot.id, writer.id);
    assert.equal(child.model.id, "m2");
    assert.notEqual(child.sessionId, parent.sessionId);
    assert.equal(child.devices, undefined);
    assert.equal(child.computer, undefined);
    assert.equal(child.teammates, undefined);
    assert.match(child.prompt, /写出读书会的三项安排/);
    assert.doesNotMatch(child.prompt, /原消息不应转发/);
    assert.equal((await call(child, begin(child, lead, "不能继续分派"))()).ok, false);
    assert.equal((await call(parent, { ...args, task: "改为别的任务" })()).ok, false);
    assert.equal((await call(parent, begin(parent, reviewer, task))()).ok, false);
    finish(child.jobId, "议程、地点和时间");
    const reply = await first();
    assert.equal(reply.ok, true, reply.error);
    assert.match(reply.content, /议程、地点和时间/);
    assert.equal((await duplicate()).content, reply.content);
    assert.equal((await call(parent, args)()).content, reply.content);
    assert.equal((await call(parent, begin(parent, writer, task))()).ok, false);
    assert.equal(children().length, 1);
    emit(parent.jobId, { kind: "tool_end", id: args.toolCallId, ok: true, output: reply.content });
    finish(parent.jobId, "已汇总");
    await deps.runs.settled();
    const messages = (await web.get<MessagePage>("/api/chats/" + chat + "/messages")).body.messages;
    const board = (await web.get<BoardTask[]>("/api/board")).body;
    const tree = board.find((item) => item.id === parent.jobId)!;
    assert.equal(tree.status, "succeeded");
    assert.deepEqual(
      tree.nodes.map((n) => n.dependsOn),
      [[], [parent.jobId]],
    );
    assert.equal(tree.nodes[1]?.messageId, messages[2]!.id);
    assert.equal(messages.length, 3);
    const assignment = messages[1]!.parts.find(
      (p) => p.kind === "tool" && p.id === args.toolCallId,
    );
    assert.ok(assignment?.kind === "tool");
    assert.deepEqual(assignment.delegation, {
      messageId: messages[2]!.id,
      botId: writer.id,
      name: writer.name,
      task,
    });
    assert.equal(messages[2]!.reference?.id, messages[1]!.id);
  });

  test("同事回答达到上限时，分派保留公开片段和原因，主任务收到未完成的结果", async () => {
    const parent = (await send(await group(), "请协作"))[0]!;
    const args = begin(parent, writer, "写出议程和时间");
    const offset = runner.sent.length;
    const result = call(parent, args);
    const child = await wait(() =>
      runner.sent.slice(offset).find((m): m is Job => m.type === "job"),
    );
    emit(child.jobId, { kind: "tool_start", id: "lookup", name: "read", args: { path: "memo" } });
    emit(child.jobId, { kind: "tool_end", id: "lookup", ok: true, output: "工作记录原文" });
    emit(child.jobId, { kind: "text", text: "议程是共读" });
    runner.receive({
      type: "done",
      jobId: child.jobId,
      seq: next(child.jobId),
      status: "partial",
      error: "回答达到输出上限",
    });
    const reply = await result();
    assert.equal(reply.ok, false);
    assert.match(reply.error, /只完成了一部分.*回答达到输出上限.*议程是共读/s);
    assert.doesNotMatch(reply.error, /工作记录原文/);
    emit(parent.jobId, { kind: "tool_end", id: args.toolCallId, ok: false, output: reply.error });
    finish(parent.jobId, "已确定议程，时间待确认");
    await deps.runs.settled();
  });

  test("群里直接点名多人时不再额外分派，收窄成员后旧名单失效", async () => {
    const chat = await group();
    const jobs = await send(chat, `@${lead.name} @${writer.name} 各写一段`);
    assert.equal(jobs.length, 2);
    for (const job of jobs) {
      assert.equal(job.teammates, undefined);
      finish(job.jobId, "完成");
    }
    await deps.runs.settled();
    const parent = (await send(chat, "请协作"))[0]!;
    const args = begin(parent, writer, "请整理");
    assert.equal((await web.patch("/api/chats/" + chat, { memberBotIds: [lead.id] })).status, 200);
    const result = await call(parent, args)();
    assert.equal(result.ok, false);
    assert.match(result.error, /变更/);
    finish(parent.jobId, "成员已变化");
    await deps.runs.settled();
  });

  test("单聊只允许明确点名的同事，停止父任务立即取消分派，未等到 done 也不能另派", async () => {
    const plain = (await send(lead.chatId, "请整理今天的安排"))[0]!;
    assert.equal(plain.teammates, undefined);
    finish(plain.jobId, "已整理");
    await deps.runs.settled();
    const parent = (await send(lead.chatId, "请 @撰稿 和 @复核 协作"))[0]!;
    assert.deepEqual(
      parent.teammates?.map((p) => p.id).toSorted(),
      [writer.id, reviewer.id].toSorted(),
    );
    const offset = runner.sent.length;
    const result = call(parent, begin(parent, writer, "写初稿"));
    const child = await wait(() => runner.sent.slice(offset).find((m) => m.type === "job"));
    assert.ok(deps.hub.stop(parent.jobId));
    assert.equal(deps.hub.job(child.jobId), undefined);
    assert.ok(runner.sent.some((m) => m.type === "abort" && m.jobId === child.jobId));
    assert.equal((await call(parent, begin(parent, reviewer, "检查初稿"))()).ok, false);
    assert.equal((await result()).ok, false);
    finish(parent.jobId, "");
    await deps.runs.settled();
    assert.equal(runner.sent.slice(offset).filter((m) => m.type === "job").length, 1);
  });

  test("看板按绑定并行启动，等待两份结果后只汇总一次，失败时阻断依赖", async () => {
    const definition = {
      name: "调研",
      steps: [
        {
          id: "summary",
          name: "汇总",
          botId: lead.id,
          input: "总结 {{goal}}",
          dependsOn: ["a", "b"],
        },
        { id: "a", name: "访谈", botId: writer.id, input: "访谈 {{goal}}", dependsOn: [] },
        { id: "b", name: "分析", botId: reviewer.id, input: "分析 {{goal}}", dependsOn: [] },
      ],
    };
    const cycle = {
      ...definition,
      steps: definition.steps.map((s) => ({ ...s, dependsOn: ["a"] })),
    };
    assert.equal((await web.post("/api/workflows", cycle)).status, 400);
    const saved = await web.post<SavedWorkflow>("/api/workflows", definition);
    assert.equal(saved.status, 200);
    assert.ok(
      (await web.get<SavedWorkflow[]>("/api/workflows")).body.some((d) => d.id === saved.body.id),
    );
    const at = runner.sent.length;
    const jobs = () => runner.sent.slice(at).filter((m): m is Job => m.type === "job");
    const start = async () => {
      const res = await web.post<BoardTask>("/api/workflow-runs", {
        definition: saved.body,
        goal: "阅读体验 @" + lead.name,
      });
      assert.equal(res.status, 200, JSON.stringify(res.body));
      assert.deepEqual(
        res.body.nodes.map((n) => n.status),
        ["running", "running", "queued"],
      );
      return async () => (await web.get<BoardTask>("/api/workflow-runs/" + res.body.id)).body;
    };
    const read = await start();
    assert.deepEqual(
      jobs().map((j) => j.bot.id),
      [writer.id, reviewer.id],
    );
    assert.match(jobs()[0]!.prompt, /访谈 阅读体验/);
    finish(jobs()[0]!.jobId, "用户意见");
    await deps.runs.settled();
    assert.equal((await read()).nodes[2]?.status, "queued");
    finish(jobs()[1]!.jobId, "市场反馈");
    const summary = await wait(() => jobs()[2]);
    assert.equal(summary.bot.id, lead.id);
    assert.match(summary.prompt, /用户意见/);
    assert.match(summary.prompt, /市场反馈/);
    finish(summary.jobId, "总结");
    await deps.runs.settled();
    assert.equal((await read()).status, "succeeded");
    const fail = await start();
    finish(jobs()[3]!.jobId, "");
    finish(jobs()[4]!.jobId, "分析完成");
    await deps.runs.settled();
    const failed = await fail();
    assert.equal(failed.status, "failed");
    assert.equal(failed.nodes[2]?.status, "blocked");
    assert.equal(jobs().length, 5);
  });
});
