/**
 * 登录网页、模拟外部账号、真实数据库和 runner 协议走完整的双向流程。
 */
import assert from "node:assert/strict";
import { describe, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import type { Bot, ImApp, ImCode, ImHistory, ImReceipt, MessagePage } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { useTestDatabase, skipWithoutDatabase } from "#testing/database.ts";
import { joinRunner } from "#testing/runner.ts";
import type { Incoming, Outgoing, Receiver } from "./adapter.ts";

async function until(check: () => boolean | Promise<boolean>) {
  for (let n = 0; n < 200; n++) {
    if (await check()) return;
    await wait(35);
  }
  assert.fail("没有等到预期的网关事件");
}

describe("聊天软件接入", { skip: skipWithoutDatabase }, () => {
  const t = useTestDatabase();
  test("验证、绑定、审批、去重、回复、跨来源、补发与断开", async (context) => {
    let client: Receiver | undefined;
    const sent: Outgoing[] = [];
    let uncertain = false;
    const app = await testDeps(t.db, {
      imConnect: async () => ({
        identity: "test-account",
        name: "项目助手",
        listen: async (r) => {
          client = r;
          r.state(true);
        },
        send: async (out) => {
          if (uncertain) throw new Error("timeout");
          sent.push(out);
          return String(sent.length);
        },
        download: async () => new Response("测试文件"),
      }),
    });
    context.after(() => app.im.close());
    const web = testClient(app.http);
    assert.equal((await web.get("/api/im")).status, 401);
    const host = await joinRunner(app.hub);
    await app.persist.settled();
    await web.post("/api/setup", {
      name: "小王",
      email: "test@example.com",
      password: "correct horse",
    });
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/m" })).status, 200);
    const base = "/api/im/bots/" + bot.id;
    const login = await web.post<ImApp>(base, {
      platform: "feishu",
      appId: "cli_a",
      secret: "NEVER_PRINT",
    });
    assert.equal(login.status, 200);
    assert.equal(login.body.state, "ready");
    assert.ok(client);
    const receiver: Receiver = client;
    const apps = async () => (await web.get<ImApp[]>("/api/im")).body;
    assert.ok(!JSON.stringify(await apps()).includes("NEVER_PRINT"));
    const codePath = "/api/im/apps/" + login.body.id + "/code";
    const code = (await web.post<ImCode>(codePath)).body.code;
    const send = (externalId: string, text: string, extra: Partial<Incoming> = {}) =>
      receiver.receive({
        externalId,
        text,
        sender: "alice",
        peer: "private",
        group: false,
        name: "小王",
        thread: "",
        ...extra,
      });
    const group = { group: true, peer: "g1", name: "项目组" };
    await send("1", code, group);
    assert.equal((await apps())[0]?.bound, false);
    await send("2", code);
    assert.equal((await apps())[0]?.bound, true);
    await send("3", code, { sender: "mallory" });
    assert.match(sent.at(-1)!.text, /失效/);
    await send("4", "敏感群消息", group);
    const place = (await apps())[0]!.places[0]!;
    assert.equal(place.approved, false);
    assert.equal(
      (await web.put("/api/im/places/" + place.placeId, { approved: true })).status,
      200,
    );
    const jobs = () => host.sent.filter((m) => m.type === "job");
    const page = async () =>
      (await web.get<MessagePage>("/api/chats/" + bot.chatId + "/messages")).body.messages;
    assert.equal((await page()).length, 0);
    await Promise.all([send("5", "你好", group), send("5", "你好", group)]);
    await until(() => jobs().length === 1);
    const finish = (text: string) => {
      const jobId = jobs().at(-1)!.jobId;
      host.receive({ type: "event", jobId, seq: 1, event: { kind: "text", text } });
      host.receive({ type: "done", jobId, seq: 2, status: "succeeded" });
    };
    assert.match(jobs()[0]!.prompt, /小王 · 飞书群「项目组」/);
    const first = (await page())[0]!;
    assert.equal(first.source?.placeId, place.placeId);
    assert.equal(first.parts.length, 1);
    await until(() => sent.some((m) => m.progress));
    const progress = sent.find((m) => m.progress)!;
    const progressId = String(sent.indexOf(progress) + 1);
    assert.equal(await receiver.stop?.(progress.key, "mallory", "g1", progressId), false);
    assert.equal(await receiver.stop?.(progress.key, "alice", "g2", progressId), false);
    assert.equal(await receiver.stop?.(progress.key, "alice", "g1", "wrong"), false);
    finish("待审初稿");
    const drafts = async () =>
      (await web.get<import("@minibot/protocol/api").DraftInbox>("/api/drafts")).body.items;
    await until(async () => !!(await drafts()).length);
    const draft = (await drafts())[0]!;
    assert.equal(draft.text, "待审初稿");
    assert.match(draft.target, /项目组/);
    assert.equal(
      sent.some((m) => m.text === "待审初稿"),
      false,
    );
    const decision = "/api/drafts/" + draft.id;
    assert.equal(
      (await web.post(decision, { action: "edit", version: 1, text: "发布完成" })).status,
      200,
    );
    assert.equal(
      (await web.post(decision, { action: "approve", version: 1, text: "旧版" })).status,
      409,
    );
    const approve = () => web.post(decision, { action: "approve", version: 2, text: "发布完成" });
    assert.deepEqual(
      (await Promise.all([approve(), approve()])).map((r) => r.status).toSorted(),
      [200, 409],
    );
    assert.equal((await drafts())[0]!.history[1]!.actor, "小王");
    assert.equal(
      (
        await web.put("/api/drafts/policy/" + bot.id, {
          reply: true,
          notice: false,
          document: true,
        })
      ).status,
      200,
    );
    await until(() => sent.some((m) => m.text === "发布完成"));
    await until(async () => (await drafts())[0]?.history.at(-1)?.action === "已送达");
    assert.equal(sent.filter((m) => m.text === "发布完成").length, 1);
    assert.equal(sent.find((m) => m.text === "发布完成")?.edit, progressId);
    assert.equal(await receiver.stop?.(progress.key, "alice", "g1", progressId), false);
    await send("6", "补充", group);
    await until(() => jobs().length === 2);
    await web.post("/api/chats/" + bot.chatId + "/messages", {
      text: "内部备注",
      replyTo: first.id,
    });
    finish("内部内容");
    await until(() => sent.some((m) => m.text.includes("详情见 minibot")));
    assert.ok(!sent.some((m) => m.text === "内部内容"));
    const history = (await web.get<ImHistory[]>("/api/im/places/" + place.placeId + "/history"))
      .body;
    assert.ok(!JSON.stringify(history).includes("内部"));
    assert.ok(history.some((h) => h.text === "发布完成"));
    const body = { requestId: crypto.randomUUID(), text: "请复查" };
    uncertain = true;
    const path = "/api/im/messages/" + first.id + "/reply";
    await web.post(path, body);
    await web.post(path, body);
    const receipts = async () => (await web.get<ImReceipt[]>(base + "/receipts")).body;
    await until(async () => (await receipts()).some((r) => r.state === "unknown"));
    const retries = (await receipts()).filter((r) => r.text === body.text);
    assert.equal(retries.length, 1);
    uncertain = false;
    assert.equal((await web.post("/api/im/deliveries/" + retries[0]!.id + "/retry")).status, 200);
    await until(() => sent.some((m) => m.text === body.text));
    assert.equal(jobs().length, 2);
    await send("6a", "请单独回复项目组", group);
    await until(() => jobs().length === 3);
    const job = jobs().at(-1)!;
    assert.equal(job.im, true);
    async function call(callId: string, args: object) {
      const request = { type: "call", jobId: job.jobId, callId, tool: "im", args };
      host.receive(request);
      host.receive(request);
      const result = () => host.sent.filter((m) => m.type === "result" && m.callId === callId);
      await until(() => result().length === 2);
      assert.deepEqual(result()[0], result()[1]);
      return result()[0]!;
    }
    const list = await call("targets", { action: "list" });
    assert.equal(JSON.parse(list.content)[0].target, place.placeId);
    assert.equal(
      (await call("other", { action: "send", target: crypto.randomUUID(), text: "不能转发" })).ok,
      false,
    );
    assert.equal(
      (
        await call("file", {
          action: "send",
          target: place.placeId,
          text: "不应入队",
          fileId: crypto.randomUUID(),
        })
      ).ok,
      false,
    );
    assert.equal(
      (await call("reply", { action: "send", target: place.placeId, text: "已通知项目组" })).ok,
      true,
    );
    await web.put("/api/drafts/policy/" + bot.id, { reply: true, notice: true, document: true });
    const held = await call("notice", { action: "send", target: place.placeId, text: "明天停服" });
    assert.match(held.content, /待确认/);
    const notice = (await drafts())[0]!;
    assert.equal(notice.kind, "notice");
    assert.equal(notice.text, "明天停服");
    assert.equal(
      (await web.post("/api/drafts/" + notice.id, { action: "discard", version: 1 })).status,
      200,
    );
    finish("不重复发送");
    await until(() => sent.some((m) => m.text === "已通知项目组"));
    assert.equal(sent.filter((m) => m.text === "已通知项目组").length, 1);
    assert.ok(
      !(await receipts()).some((r) =>
        ["不应入队", "不能转发", "不重复发送", "明天停服"].includes(r.text),
      ),
    );
    await send("rewrite", "起草内容", group);
    await until(() => jobs().length === 4);
    finish("周一见");
    await until(async () => (await drafts()).length === 3);
    const rewritePath = "/api/drafts/" + (await drafts())[0]!.id;
    assert.equal(
      (await web.post(rewritePath, { action: "return", version: 1, note: "改到周二" })).status,
      200,
    );
    assert.match(jobs().at(-1)!.prompt, /改到周二/);
    finish("周二见");
    await until(async () => (await drafts())[0]?.text === "周二见");
    assert.equal((await web.post(rewritePath, { action: "discard", version: 3 })).status, 200);
    assert.equal((await drafts())[0]!.state, "discarded");
    assert.ok(!sent.some((m) => m.text === "周一见" || m.text === "周二见"));
    host.close();
    await app.persist.settled();
    await send("offline", "请检查工作环境", group);
    await until(() => sent.some((o) => o.text.includes("任务未执行")));
    assert.equal(jobs().length, 5);
    assert.equal(
      (await page()).filter((m) =>
        m.parts.some((p) => p.kind === "text" && p.text === "请检查工作环境"),
      ).length,
      1,
    );
    await web.delete("/api/im/apps/" + login.body.id + "/binding");
    await send("7", "未绑定", group);
    await web.delete("/api/im/apps/" + login.body.id);
    assert.equal(receiver.signal.aborted, true);
    assert.equal((await apps())[0]?.state, "off");
    assert.ok(!JSON.stringify(await page()).includes(code));
    assert.equal(jobs().length, 5);
    const reconnect = await web.post<ImApp>(base, {
      platform: "feishu",
      appId: "cli_a",
      secret: "NEW_SECRET",
    });
    assert.notEqual(reconnect.body.id, login.body.id);
    assert.ok((await receipts()).some((r) => r.text === "发布完成"));
    assert.equal((await web.post(path, { ...body, requestId: crypto.randomUUID() })).status, 409);
    const eventSource = await web.post<ImApp>(base, { platform: "ntfy" });
    assert.equal(eventSource.status, 200);
    assert.equal(eventSource.body.lastReceived, undefined);
    assert.equal((await web.post("/api/im/apps/" + eventSource.body.id + "/code")).status, 400);
    const notification = {
      sender: "service",
      thread: "",
      group: false,
      peer: "topic",
      name: "订阅",
      externalId: "nt-1",
      text: "服务器状态变化",
    };
    await client.receive(notification);
    await client.receive(notification);
    const source = (await apps()).find((a) => a.id === eventSource.body.id)!;
    assert.ok(source.lastReceived);
    assert.equal(source.bound, false);
    assert.equal(
      (await page()).filter((m) => JSON.stringify(m.parts).includes("服务器状态变化")).length,
      1,
    );
    assert.equal(jobs().length, 5);
  });
});
