/** 从真实的成员会话、工具调用和网页决定进入投递队列。平台只用内存中的接收器。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, describe, test } from "node:test";
import { setTimeout as delay } from "node:timers/promises";
import { eq } from "drizzle-orm";
import type { Job, JobEvent, Result } from "@minibot/protocol";
import { retryMode } from "@minibot/protocol/api";
import type {
  Bot,
  Briefing,
  Chat,
  ImApp,
  ImCode,
  ImDraft,
  ImReceipt,
  Invite,
  MessagePage,
  SessionState,
} from "@minibot/protocol/api";
import { pgErrorCode } from "#core/db/client.ts";
import { messages } from "#core/db/schema/index.ts";
import { testDeps, type TestDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { joinRunner, type FakeSocket } from "#testing/runner.ts";
import { Rejected, type Incoming, type Outgoing, type Receiver } from "./adapter.ts";
import { installation } from "./im.repository.ts";
import { authorizedPlace, claim } from "./queue.repository.ts";

async function until<T>(read: () => T | undefined | Promise<T | undefined>) {
  const end = Date.now() + 15000;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < end, "没有等到草稿或回执");
    await delay(20);
  }
}

describe("成员核对外发消息", { skip: skipWithoutDatabase }, () => {
  let deps: TestDeps;
  let runner: FakeSocket;
  let web: ReturnType<typeof testClient>, partner: typeof web;
  let bot: Bot, app: ImApp, receiver: Receiver;
  let target: string;
  // 先登记网关和工作环境的清理，断连事件写完库才能关闭临时数据库。
  after(async () => {
    if (!deps) return;
    await deps.im.close();
    await deps.runs.closeGroups();
    deps.hub.stopJobs(deps.hub.running().map((job) => job.id));
    await deps.runs.settled();
    runner?.close();
    await deps.persist.settled();
  });
  const t = useTestDatabase();
  const sent: Outgoing[] = [];
  let progressGate: Promise<void> | undefined;
  const seq = new Map<string, number>();
  const credentials = { platform: "feishu", appId: "cli_demo", secret: "DO_NOT_EXPOSE" };
  const group = {
    group: true,
    peer: "group-id",
    name: "活动组",
    thread: "thread-id",
    topic: "报名",
  };
  const next = (jobId: string) => {
    const n = (seq.get(jobId) ?? 0) + 1;
    seq.set(jobId, n);
    return n;
  };
  const emit = (jobId: string, event: JobEvent) =>
    runner.receive({ type: "event", jobId, seq: next(jobId), event });
  const page = async (id = bot.chatId) =>
    (await web.get<MessagePage>("/api/chats/" + id + "/messages")).body.messages;
  const jobs = () => runner.sent.filter((m): m is Job => m.type === "job");
  const base = () => "/api/im/bots/" + bot.id;
  const receipts = async () => (await web.get<ImReceipt[]>(base() + "/receipts")).body;
  const summary = async (draft: ImDraft) =>
    (await deps.im.outstandingDrafts()).find((row) => row.id === draft.id);
  async function briefing(draft: ImDraft) {
    const response = await web.get<Briefing>("/api/briefing");
    assert.equal(response.status, 200);
    const item = response.body.pending.find((p) => p.kind === "draft" && p.id === draft.id);
    return {
      state: item?.kind === "draft" ? item.state : undefined,
      sending: response.body.hasSendingDrafts === true,
    };
  }
  const send = (text: string, extra: Partial<Incoming> = {}) =>
    receiver.receive({
      sender: "sender-id",
      peer: "private-id",
      name: "小周",
      thread: "",
      group: false,
      externalId: randomUUID(),
      text,
      ...extra,
    });
  async function bind() {
    const code = await web.post<ImCode>("/api/im/apps/" + app.id + "/code");
    await send(code.body.code);
  }
  async function launch(chatId = bot.chatId, text = "请拟好活动通知，先给我看，等确认再发。") {
    const at = jobs().length;
    const req = await web.post("/api/chats/" + chatId + "/messages", { text });
    assert.equal(req.status, 200);
    const job = await until(() => jobs()[at]);
    assert.equal(job.im, true);
    return job.jobId;
  }
  async function finish(jobId: string, status: "succeeded" | "cancelled" = "succeeded") {
    emit(jobId, { kind: "text", text: "草稿正文不得自动发回原群" });
    runner.receive({ type: "done", jobId, status, seq: next(jobId) });
    await deps.runs.settled();
  }
  async function call(jobId: string, args: object, replay = false) {
    const callId = randomUUID();
    const packet = { type: "call", jobId, callId, tool: "im", args };
    runner.receive(packet);
    if (replay) runner.receive(packet);
    const rows = () =>
      runner.sent.filter((m): m is Result => m.type === "result" && m.callId === callId);
    const result = await until(() => rows()[replay ? 1 : 0]);
    if (replay) assert.deepEqual(result, rows()[0]);
    return result;
  }
  async function propose(jobId: string, text: string, to = target) {
    const id = randomUUID();
    const args = { action: "draft", target: to, text };
    emit(jobId, { kind: "tool_start", name: "im", id, args });
    const result = await call(jobId, { ...args, toolCallId: id }, true);
    assert.ok(result.ok, !result.ok ? result.error : "");
    assert.match(result.content, /尚未发送/);
    emit(jobId, { kind: "tool_end", id, ok: true, output: result.content });
    const part = deps.hub.job(jobId)?.parts.at(-1);
    assert.ok(part?.kind === "tool" && part.imDraft);
    assert.ok(!JSON.stringify(part).includes(text));
    const path = "/api/im/drafts/" + part.imDraft.id;
    const read = async () => {
      const response = await web.get<ImDraft>(path);
      assert.equal(response.status, 200);
      return response.body;
    };
    const draft = await read();
    assert.equal(draft.state, "pending");
    assert.equal(draft.text, text);
    return {
      step: id,
      path,
      read,
      draft,
      confirm: { action: "confirm", revision: draft.revision, expectedTarget: to },
    };
  }

  async function privateDraft(text: string) {
    const at = jobs().length;
    await send("查看安排");
    const incoming = await until(() => jobs()[at]);
    const result = await call(incoming.jobId, { action: "list" });
    assert.ok(result.ok);
    const list = JSON.parse(result.content);
    assert.equal(list.length, 1);
    const privateTarget = list[0].target;
    assert.notEqual(privateTarget, target);
    const id = randomUUID();
    const args = {
      action: "draft",
      target,
      text: "不能代拟给另一个群",
    };
    emit(incoming.jobId, { kind: "tool_start", id, name: "im", args });
    const cross = await call(incoming.jobId, { ...args, toolCallId: id });
    assert.equal(cross.ok, false);
    emit(incoming.jobId, { kind: "tool_end", id, ok: false, output: cross.error });
    const item = await propose(incoming.jobId, text, privateTarget);
    await finish(incoming.jobId);
    assert.equal(item.draft.name, "飞书私聊 · 小周");
    return item;
  }

  before(async () => {
    deps = await testDeps(t.db, {
      imConnect: async () => ({
        name: "活动助手",
        identity: "account-id",
        async listen(r) {
          receiver = r;
          r.state(true);
        },
        async send(out) {
          sent.push(out);
          const receipt = "external-" + sent.length;
          if (out.progress && progressGate) await progressGate;
          if (out.text === "超时的消息") throw new Error("timeout");
          if (out.text === "平台拒绝的消息") throw new Rejected("该群禁止发言");
          return receipt;
        },
        download: async () => new Response(),
      }),
    });
    runner = await joinRunner(deps.hub);
    await deps.persist.settled();
    web = testClient(deps.http);
    partner = testClient(deps.http);
    await web.post("/api/setup", {
      name: "小周",
      email: "zhou@example.test",
      password: "correct horse",
    });
    const invite = (await web.post<Invite>("/api/invites")).body;
    const joined = await partner.post<SessionState>("/api/invites/" + invite.token + "/accept", {
      name: "小王",
      email: "wang@example.test",
      password: "battery staple",
    });
    assert.equal(joined.body.state, "signedIn");
    await web.patch("/api/settings", { defaultModel: "faux/m" });
    bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    app = (await web.post<ImApp>(base(), credentials)).body;
    await bind();
    await send("发现活动群", group);
    target = (await web.get<ImApp[]>("/api/im")).body[0]!.places[0]!.placeId;
    await web.put("/api/im/places/" + target, { approved: true });
    await send("请先拟好报名通知", { ...group, externalId: "first-request" });
    const initial = await until(() => jobs()[0]);
    assert.equal(initial.im, true);
    const list = await call(initial.jobId, { action: "list" });
    assert.ok(list.ok);
    assert.equal(JSON.parse(list.content)[0].target, target);
    const sample = await propose(initial.jobId, "外部请求的待审内容");
    await finish(initial.jobId);
    await until(() => sent.find((m) => m.replyTo === "first-request" && !m.progress));
    assert.deepEqual(
      sent.filter((m) => m.replyTo === "first-request" && !m.progress).map((m) => m.text),
      ["请到 minibot 原对话查看草稿。"],
    );
    assert.equal((await web.post(sample.path, { action: "cancel", revision: 1 })).status, 200);
    assert.equal(
      (await receipts()).some((r) => r.text.includes("不得自动发回")),
      false,
    );
  });

  test("同一张卡重连不重复，编辑后旧版本失效，两位成员只排队一次且回执保留原话题", async () => {
    const jobId = await launch();
    const orphan = await call(jobId, {
      action: "draft",
      target,
      toolCallId: randomUUID(),
      text: "不能凭空插入待处理",
    });
    assert.equal(orphan.ok, false);
    const item = await propose(jobId, "周五开放报名");
    const { path, draft, confirm } = item;
    assert.equal(draft.name, "飞书群「活动组」 · 报名");
    assert.equal(draft.account, "活动助手");
    assert.doesNotMatch(JSON.stringify(draft), /sender-id|group-id|account-id|DO_NOT_EXPOSE/);
    const direct = await call(jobId, { action: "send", target, text: draft.text });
    assert.equal(direct.ok, false);
    await finish(jobId);
    assert.equal(
      (await call(jobId, { action: "draft", toolCallId: "expired", target, text: "过期" })).ok,
      false,
    );
    const reply = (await page()).find((m) => m.run?.id === jobId);
    assert.ok(reply && reply.parts.some((p) => p.kind === "tool" && p.imDraft?.id === draft.id));
    const outstanding = await deps.im.outstandingDrafts();
    const entry = outstanding.find((d) => d.id === draft.id);
    assert.ok(entry && entry.at > 0);
    assert.deepEqual(entry, {
      id: draft.id,
      botId: bot.id,
      chatId: bot.chatId,
      messageId: reply.id,
      name: draft.name,
      at: entry.at,
      state: "pending",
    });
    assert.equal(outstanding.filter((d) => d.id === draft.id).length, 1);
    assert.equal((await briefing(draft)).state, "pending");
    assert.equal(
      (await receipts()).some((r) => r.draftId === draft.id),
      false,
    );
    const guest = testClient(deps.http);
    assert.equal((await guest.get(path)).status, 401);
    assert.equal((await guest.post(path, confirm)).status, 401);
    assert.equal((await web.post(path, { ...confirm, text: "换内容" })).status, 400);
    assert.equal((await web.post(path, { ...confirm, expectedTarget: randomUUID() })).status, 409);
    const text = "周六开放报名\n现场签到";
    const edit = { action: "edit", revision: draft.revision, text };
    const edited = await partner.post<ImDraft>(path, edit);
    assert.equal(edited.status, 200);
    assert.equal(edited.body.revision, 2);
    for (const old of [confirm, edit, { action: "cancel", revision: 1 }])
      assert.equal((await web.post(path, old)).status, 409);
    const request = { ...confirm, revision: edited.body.revision };
    const attempts = await Promise.all([web.post(path, request), partner.post(path, request)]);
    assert.deepEqual(attempts.map((r) => r.status).toSorted(), [200, 409]);
    assert.notEqual((await summary(draft))?.state, "pending");
    await until(async () => ((await item.read()).receipt?.state === "sent" ? true : undefined));
    assert.equal(await summary(draft), undefined);
    const decided = (await partner.get<ImDraft>(path)).body;
    assert.equal(decided.state, "confirmed");
    assert.ok(decided.decidedBy && decided.decidedAt);
    assert.equal(decided.receipt?.text, text);
    assert.equal(decided.receipt?.messageId, reply.id);
    assert.equal(decided.receipt?.place.placeId, target);
    assert.equal((await web.post(path, request)).status, 409);
    assert.equal((await receipts()).filter((r) => r.draftId === draft.id).length, 1);
    assert.deepEqual(
      sent.filter((m) => m.text === text),
      [
        {
          peer: group.peer,
          thread: group.thread,
          text,
          key: decided.receipt?.id,
          replyTo: "first-request",
        },
      ],
    );
    assert.equal(
      sent.some((m) => m.text === draft.text || m.text === "外部请求的待审内容"),
      false,
    );
  });

  test("平台超时保留全文和核对提示，重复确认、补发入口与重启都不能再次外发", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "超时的消息");
    await finish(jobId);
    assert.equal((await web.post(item.path, item.confirm)).status, 200);
    const receipt = await until(async () => {
      const r = (await item.read()).receipt;
      return r?.state === "unknown" ? r : undefined;
    });
    assert.equal(receipt.text, item.draft.text);
    assert.match(receipt.reason ?? "", /请先核对/);
    assert.equal((await web.post(item.path, item.confirm)).status, 409);
    assert.equal((await web.post("/api/im/deliveries/" + receipt.id + "/retry")).status, 409);
    await deps.im.close();
    await deps.im.start();
    assert.equal((await item.read()).receipt?.state, "unknown");
    assert.equal((await summary(item.draft))?.state, "unknown");
    assert.equal((await briefing(item.draft)).state, "unknown");
    assert.equal(sent.filter((m) => m.text === receipt.text).length, 1);
  });

  test("明确拒绝的回执进入简报，不能从失败记录绕开确认再次发送", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "平台拒绝的消息");
    await finish(jobId);
    assert.equal((await web.post(item.path, item.confirm)).status, 200);
    const receipt = await until(async () => {
      const r = (await item.read()).receipt;
      return r?.state === "failed" ? r : undefined;
    });
    const failed = await summary(item.draft);
    assert.equal(failed?.state, "failed");
    assert.equal((await briefing(item.draft)).state, "failed");
    assert.equal(failed?.messageId, receipt.messageId);
    assert.equal(JSON.stringify(failed).includes(receipt.text), false);
    assert.equal((await web.post("/api/im/deliveries/" + receipt.id + "/retry")).status, 409);
  });

  test("确认人已不存在导致决定写入失败时，同一事务内的投递一起回滚", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "不能脱离成员决定单独入队");
    await finish(jobId);
    // 模拟网页鉴权后账号被删除，外键检查会在写入确认人时失败。
    await assert.rejects(
      deps.im.decideDraft(item.draft.id, randomUUID(), {
        action: "confirm",
        revision: item.draft.revision,
        expectedTarget: item.draft.target,
      }),
      (error) => pgErrorCode(error) === "23503",
    );
    assert.deepEqual(await item.read(), item.draft);
    assert.equal(
      (await receipts()).some((row) => row.draftId === item.draft.id),
      false,
    );
    assert.equal((await web.post(item.path, { action: "cancel", revision: 1 })).status, 200);
  });

  test("发送途中重启只恢复为待核对，仍可读到原文但不能重放", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "服务重启前的原文");
    await finish(jobId);
    await deps.im.close();
    try {
      assert.equal((await web.post(item.path, item.confirm)).status, 200);
      assert.equal((await summary(item.draft))?.state, "sending");
      const claimed = await t.db.transaction((tx) => claim(tx, app.id));
      assert.equal(claimed?.draftId, item.draft.id);
      assert.equal((await item.read()).receipt?.state, "sending");
      assert.equal((await summary(item.draft))?.state, "sending");
      assert.deepEqual(await briefing(item.draft), { state: undefined, sending: true });
    } finally {
      await deps.im.start();
    }
    const receipt = (await item.read()).receipt;
    assert.ok(receipt && receipt.state === "unknown");
    assert.equal((await summary(item.draft))?.state, "unknown");
    assert.deepEqual(await briefing(item.draft), { state: "unknown", sending: false });
    assert.match(receipt.reason ?? "", /请核对/);
    assert.equal(receipt.text, item.draft.text);
    assert.equal((await partner.post(item.path, item.confirm)).status, 409);
    assert.equal((await web.post("/api/im/deliveries/" + receipt.id + "/retry")).status, 409);
    assert.equal(
      sent.some((out) => out.text === receipt.text),
      false,
    );
  });

  test("原话题又收到新消息时，新任务仍可直接发，旧草稿仍引用起草时的收件", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "旧帖的报名安排");
    await finish(jobId);
    const at = jobs().length;
    await send("直接告诉大家新的时间", { ...group, externalId: "later-request" });
    const later = await until(() => jobs()[at]);
    assert.equal((await call(later.jobId, { action: "send", target, text: "最新时间" })).ok, true);
    await finish(later.jobId);
    assert.equal((await web.post(item.path, item.confirm)).status, 200);
    const direct = await until(() => sent.find((o) => o.text === "最新时间"));
    const confirmed = await until(() => sent.find((o) => o.text === item.draft.text));
    assert.equal(direct.replyTo, "later-request");
    assert.equal(confirmed.replyTo, "first-request");
    assert.equal(confirmed.thread, group.thread);
    assert.equal(confirmed.peer, group.peer);
  });

  test("结束时进度尚无平台编号，收到回执后用一条无正文提示替换进度", async () => {
    let release!: () => void;
    progressGate = new Promise<void>((resolve) => {
      release = resolve;
    });
    const at = jobs().length;
    const token = randomUUID();
    const outgoing = () => sent.filter((m) => m.replyTo === token);
    let progress: Outgoing;
    try {
      await send("先拟好集合通知", { ...group, externalId: token });
      const external = await until(() => jobs()[at]);
      await propose(external.jobId, "核对前不要发到群里");
      progress = await until(() => outgoing().find((m) => m.progress));
      const { version } = await installation(t.db, app.id);
      assert.ok(await authorizedPlace(t.db, progress.key, version));
      await finish(external.jobId);
      // 此时平台还未回执，若随后限流，已结束的任务也不能重发「正在处理」。
      assert.equal(await authorizedPlace(t.db, progress.key, version), undefined);
      await t.db.transaction(async (tx) => {
        assert.equal(await claim(tx, app.id), undefined);
      });
      assert.equal(outgoing().length, 1);
    } finally {
      progressGate = undefined;
      release();
    }
    const final = await until(() => outgoing().find((m) => !m.progress));
    assert.equal(final.edit, "external-" + (sent.indexOf(progress) + 1));
    assert.equal(final.text, "请到 minibot 原对话查看草稿。");
    assert.equal(outgoing().length, 2);
  });

  test("直接外发先于回复落库，重启后能核对，旧回复缺步骤时也不能重试", async () => {
    const jobId = await launch(bot.chatId, "直接通知活动组");
    const text = "活动组已在群里收到的通知";
    const args = { action: "send", target, text };
    emit(jobId, { kind: "tool_start", name: "im", id: randomUUID(), args });
    assert.equal((await call(jobId, args, true)).ok, true);
    await until(() => sent.find((item) => item.text === text));
    await deps.runs.settled();
    const clear = () => t.db.update(messages).set({ parts: [] }).where(eq(messages.runId, jobId));
    await clear();
    const restarted = await testDeps(t.db);
    try {
      assert.equal(await restarted.runs.recover(), 1);
      assert.equal(await restarted.runs.recover(), 0);
      const client = testClient(restarted.http);
      assert.equal(
        (
          await client.post("/api/login", {
            email: "zhou@example.test",
            password: "correct horse",
          })
        ).status,
        200,
      );
      const restored = await client.get<MessagePage>("/api/chats/" + bot.chatId + "/messages");
      const reply = restored.body.messages.find((item) => item.run?.id === jobId);
      assert.ok(reply?.reference?.author.kind === "member");
      assert.equal(retryMode(reply, reply.reference.author.id), "review");
      assert.equal(
        reply.parts.filter(
          (part) => part.kind === "tool" && part.tool === "im" && part.target === "send",
        ).length,
        1,
      );
      assert.equal(JSON.stringify(reply.parts).includes(text), false);
      await clear();
      const retry = await client.post<{ error: string }>("/api/messages/" + reply.id + "/retry", {
        runId: jobId,
      });
      assert.equal(retry.status, 409);
      assert.match(retry.body.error, /核对/);
      assert.equal(sent.filter((item) => item.text === text).length, 1);
    } finally {
      await restarted.im.close();
      await restarted.runs.closeGroups();
      await restarted.runs.settled();
      await restarted.persist.settled();
      await finish(jobId, "cancelled");
    }
  });

  test("流式回复尚未存盘时可按工具编号恢复所有已落库草稿，不泄露正文", async () => {
    const jobId = await launch();
    const pending = await propose(jobId, "待成员审阅");
    const confirmed = await propose(jobId, "确认时仍在运行");
    const cancelled = await propose(jobId, "已经取消");
    assert.equal((await web.post(confirmed.path, confirmed.confirm)).status, 200);
    assert.equal((await web.post(cancelled.path, { action: "cancel", revision: 1 })).status, 200);
    await until(async () =>
      (await confirmed.read()).receipt?.state === "sent" ? true : undefined,
    );
    await deps.runs.settled();
    // 草稿、确认和平台回执已经入库，流式回复只来得及保存其中一个步骤的开始事件。
    await t.db
      .update(messages)
      .set({
        parts: [
          { kind: "tool", tool: "im", target: "draft", id: confirmed.step, state: "running" },
        ],
      })
      .where(eq(messages.runId, jobId));
    const restarted = await testDeps(t.db);
    try {
      assert.equal(await restarted.runs.recover(), 1);
      assert.equal(await restarted.runs.recover(), 0);
      const client = testClient(restarted.http);
      const login = await client.post("/api/login", {
        email: "zhou@example.test",
        password: "correct horse",
      });
      assert.equal(login.status, 200);
      const restored = await client.get<MessagePage>("/api/chats/" + bot.chatId + "/messages");
      const reply = restored.body.messages.find((m) => m.run?.id === jobId);
      assert.ok(reply?.reference?.author.kind === "member");
      assert.equal(reply.run?.status, "failed");
      assert.equal(retryMode(reply, reply.reference.author.id), "review");
      const retry = await client.post<{ error: string }>("/api/messages/" + reply.id + "/retry", {
        runId: jobId,
      });
      assert.equal(retry.status, 409);
      assert.match(retry.body.error, /核对/);
      const cards = reply.parts.filter((p) => p.kind === "tool");
      assert.equal(cards.length, 3);
      for (const [item, state] of [
        [pending, "expired"],
        [confirmed, "confirmed"],
        [cancelled, "cancelled"],
      ] as const) {
        assert.deepEqual(
          cards.find((p) => p.id === item.step),
          {
            kind: "tool",
            id: item.step,
            tool: "im",
            target: "draft",
            state: "ok",
            imDraft: { id: item.draft.id },
          },
        );
        const current = await client.get<ImDraft>(item.path);
        assert.equal(current.status, 200);
        assert.equal(current.body.state, state);
        assert.equal(current.body.text, item.draft.text);
        assert.equal((await client.post(item.path, item.confirm)).status, 409);
      }
      assert.equal((await client.get<ImDraft>(confirmed.path)).body.receipt?.state, "sent");
      assert.equal(sent.filter((m) => m.text === confirmed.draft.text).length, 1);
    } finally {
      await restarted.im.close();
      await restarted.runs.closeGroups();
      await restarted.runs.settled();
      await restarted.persist.settled();
      await finish(jobId, "cancelled");
    }
  });

  test("确认与撤权并发，若已入队则撤回，重新批准也不会发送", async () => {
    const jobId = await launch();
    const item = await propose(jobId, "撤权时的通知");
    await finish(jobId);
    await deps.im.close();
    const url = "/api/im/places/" + target;
    try {
      const [confirmation, revoke] = await Promise.all([
        web.post(item.path, item.confirm),
        partner.put(url, { approved: false }),
      ]);
      assert.equal(revoke.status, 200);
      assert.ok(confirmation.status === 200 || confirmation.status === 409);
      const current = await item.read();
      if (confirmation.status === 200) assert.equal(current.receipt?.state, "cancelled");
      else assert.equal(current.state, "expired");
    } finally {
      await web.put(url, { approved: true });
      await deps.im.start();
    }
    assert.equal((await web.post(item.path, item.confirm)).status, 409);
    assert.equal(
      sent.some((out) => out.text === item.draft.text),
      false,
    );
  });

  test("停止任务、取消草稿或撤销再批准原群，旧窗口都不能继续发送", async () => {
    const stopped = await launch();
    const expired = await propose(stopped, "任务已停止");
    await finish(stopped, "cancelled");
    const jobId = await launch();
    const cancelled = await propose(jobId, "草稿已取消");
    const revoked = await propose(jobId, "授权已撤销");
    const queued = await propose(jobId, "等待投递时撤销");
    await finish(jobId);
    assert.equal((await web.post(cancelled.path, { action: "cancel", revision: 1 })).status, 200);
    assert.equal((await cancelled.read()).state, "cancelled");
    await deps.im.close();
    try {
      assert.equal((await web.post(queued.path, queued.confirm)).status, 200);
      assert.equal((await queued.read()).receipt?.state, "queued");
      await web.put("/api/im/places/" + target, { approved: false });
      await web.put("/api/im/places/" + target, { approved: true });
    } finally {
      await deps.im.start();
    }
    assert.equal((await queued.read()).receipt?.state, "cancelled");
    for (const item of [expired, revoked, cancelled]) {
      assert.equal((await web.post(item.path, item.confirm)).status, 409);
      if (item !== cancelled) assert.equal((await item.read()).state, "expired");
      assert.equal(
        (await deps.im.outstandingDrafts()).some((d) => d.id === item.draft.id),
        false,
      );
      assert.equal((await item.read()).receipt, undefined);
    }
  });

  test("内部群的草稿留在该群，旁观成员加入后才能处理", async () => {
    const chat = await web.post<Chat>("/api/chats", {
      name: "活动策划",
      memberUserIds: [],
      memberBotIds: [bot.id],
      leadBotId: bot.id,
    });
    assert.equal(chat.status, 200);
    const jobId = await launch(chat.body.id);
    const item = await propose(jobId, "组内核对");
    await finish(jobId);
    const row = (await deps.im.outstandingDrafts()).find((d) => d.id === item.draft.id);
    assert.equal(row?.chatId, chat.body.id);
    assert.equal((await partner.get<ImDraft>(item.path)).body.participant, false);
    assert.equal((await partner.post(item.path, item.confirm)).status, 409);
    assert.equal(
      (await partner.patch("/api/chats/" + chat.body.id + "/membership", { joined: true })).status,
      200,
    );
    assert.equal((await partner.get<ImDraft>(item.path)).body.participant, true);
    assert.equal((await partner.post(item.path, { action: "cancel", revision: 1 })).status, 200);
    assert.equal((await item.read()).state, "cancelled");
  });

  test("协作 Bot 不能借独立任务起草，原群 /stop 仍能只停止先启动的外部任务", async () => {
    const beforeGroup = jobs().length;
    await send("请先起草集合通知", group);
    const external = await until(() => jobs()[beforeGroup]);
    const item = await propose(external.jobId, "外部任务未确认的草稿");
    const lead = (await web.post<Bot>("/api/bots", { name: "活动负责人", prompt: "统筹活动" }))
      .body;
    const chat = await web.post<Chat>("/api/chats", {
      name: "活动筹备",
      memberBotIds: [lead.id, bot.id],
      leadBotId: lead.id,
    });
    const at = jobs().length;
    await web.post("/api/chats/" + chat.body.id + "/messages", { text: "请核对报名人数" });
    const parent = await until(() => jobs()[at]);
    assert.equal(parent.bot.id, lead.id);
    const text = "核对报名人数";
    const id = randomUUID();
    const callId = randomUUID();
    emit(parent.jobId, {
      kind: "tool_start",
      name: "message_bot",
      id,
      args: { bot: bot.name, text, reportBack: false },
    });
    runner.receive({
      type: "call",
      tool: "message_bot",
      jobId: parent.jobId,
      callId,
      args: { botId: bot.id, toolCallId: id, text, reportBack: false },
    });
    const result = await until(() =>
      runner.sent.find((m): m is Result => m.type === "result" && m.callId === callId),
    );
    assert.ok(result.ok, !result.ok ? result.error : "");
    emit(parent.jobId, { kind: "tool_end", id, ok: true, output: result.content });
    const child = await until(() => jobs()[at + 1]);
    assert.equal(child.bot.id, bot.id);
    assert.equal(child.independent, true);
    assert.equal(child.im, undefined);
    const args = {
      action: "draft" as const,
      target,
      text: "协作任务不得外发",
      toolCallId: randomUUID(),
    };
    assert.equal((await call(child.jobId, args)).ok, false);
    await assert.rejects(deps.im.outbound(child.jobId, bot.id, randomUUID(), args));
    const since = runner.sent.length;
    const aborts = () =>
      runner.sent.slice(since).flatMap((m) => (m.type === "abort" ? [m.jobId] : []));
    const code = await partner.post<ImCode>("/api/im/apps/" + app.id + "/code");
    await send(code.body.code, { sender: "partner-id", peer: "partner-private" });
    await send("/stop", { ...group, sender: "partner-id" });
    await send("/stop");
    assert.deepEqual(aborts(), []);
    await send("/stop", group);
    assert.deepEqual(aborts(), [external.jobId]);
    await finish(external.jobId, "cancelled");
    assert.equal((await item.read()).state, "expired");
    await finish(child.jobId);
    await finish(parent.jobId);
    assert.equal(
      (await deps.im.outstandingDrafts()).some((r) => r.chatId === chat.body.id),
      false,
    );
  });

  test("私聊和群里都有插话时，任一来源的 /stop 都不能停止混合任务", async () => {
    const at = jobs().length;
    await send("查看报名进度");
    const current = await until(() => jobs()[at]);
    const offset = runner.sent.length;
    await send("一起看看团体报名", group);
    await until(() =>
      runner.sent.slice(offset).find((m) => m.type === "steer" && m.jobId === current.jobId),
    );
    const hints = sent.length;
    await send("/stop");
    await send("/stop", group);
    assert.equal(
      runner.sent.slice(offset).some((m) => m.type === "abort"),
      false,
    );
    assert.equal(
      sent.slice(hints).filter((m) => m.text.includes("没有可在这里停止的任务")).length,
      2,
    );
    await finish(current.jobId);
  });

  test("私聊解绑再绑定、同一账号更换凭证或断开重装都不会接手旧草稿", async () => {
    const unbound = await privateDraft("原绑定");
    await web.delete("/api/im/apps/" + app.id + "/binding");
    await bind();
    const replaced = await privateDraft("原凭证");
    assert.equal(unbound.draft.target, replaced.draft.target);
    const reinstalled = (await web.post<ImApp>(base(), { ...credentials, secret: "NEW" })).body;
    assert.equal(reinstalled.id, app.id);
    assert.equal((await replaced.read()).state, "expired");
    const disconnected = await privateDraft("原接入");
    await web.delete("/api/im/apps/" + app.id);
    const nextApp = (await web.post<ImApp>(base(), credentials)).body;
    assert.notEqual(nextApp.id, app.id);
    for (const item of [unbound, replaced, disconnected]) {
      assert.equal((await item.read()).state, "expired");
      assert.equal((await web.post(item.path, item.confirm)).status, 409);
      assert.equal(
        sent.some((m) => m.text === item.draft.text),
        false,
      );
      assert.equal(
        (await deps.im.outstandingDrafts()).some((r) => r.id === item.draft.id),
        false,
      );
    }
  });

  test("不支持进度的渠道也能收到一次查看草稿的提示，不附带正文", async () => {
    const connected = await web.post<ImApp>(base(), {
      platform: "discord",
      fields: { DISCORD_BOT_TOKEN: "DEMO_ONLY" },
    });
    assert.equal(connected.status, 200);
    const code = (await web.post<ImCode>("/api/im/apps/" + connected.body.id + "/code")).body;
    await send(code.code);
    const at = jobs().length;
    const token = randomUUID();
    await send("请起草一条通知", { externalId: token });
    const job = await until(() => jobs()[at]);
    const targets = await call(job.jobId, { action: "list" });
    assert.ok(targets.ok);
    await propose(job.jobId, "只在卡片内展示的内容", JSON.parse(targets.content)[0].target);
    await finish(job.jobId);
    await until(() => sent.find((m) => m.replyTo === token));
    assert.deepEqual(
      sent.filter((m) => m.replyTo === token).map((m) => m.text),
      ["请到 minibot 原对话查看草稿。"],
    );
  });
});
