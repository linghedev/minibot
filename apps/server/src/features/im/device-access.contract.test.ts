/** 外部群和私聊进入同一个 Bot 对话。用同一绑定成员、模拟平台和配对设备检查任务来源，所有数据只在临时库里。 */
import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { describe, test } from "node:test";
import { setTimeout as wait } from "node:timers/promises";
import { PROTOCOL_VERSION, jobSchema, resultSchema, type JobEvent } from "@minibot/protocol";
import type { Bot, ImApp, ImCode, MessagePage, SignedIn } from "@minibot/protocol/api";
import { testDeps } from "#testing/app.ts";
import { testClient } from "#testing/client.ts";
import { skipWithoutDatabase, useTestDatabase } from "#testing/database.ts";
import { FakeSocket, joinRunner } from "#testing/runner.ts";
import type { Receiver } from "./adapter.ts";

async function until<T>(read: () => T | undefined, description: string): Promise<NonNullable<T>> {
  const deadline = Date.now() + 7000;
  for (;;) {
    const item = read();
    if (item != null) return item;
    assert.ok(Date.now() < deadline, "没有等到" + description);
    await wait(10);
  }
}

describe("外部聊天的个人设备权限", { skip: skipWithoutDatabase }, () => {
  const database = useTestDatabase();

  test("群消息和原回复重试不能使用绑定人的设备，私聊可以，群内插话撤回原有审批", async (context) => {
    let connected: Receiver | undefined;
    const app = await testDeps(database.db, {
      imConnect: async () => ({
        identity: "device-test",
        name: "值班助手",
        listen: async (receiver) => {
          connected = receiver;
          receiver.state(true);
        },
        send: async () => randomUUID(),
        download: async () => assert.fail("消息不含附件"),
      }),
    });
    const web = testClient(app.http);
    const host = await joinRunner(app.hub);
    const mac = new FakeSocket();
    context.after(async () => {
      await app.im.close();
      app.hub.stopJobs(app.hub.running().map((job) => job.id));
      mac.close();
      host.close();
      await app.devices.shutdown();
      await app.runs.settled();
      await app.persist.settled();
      app.routines.stop();
    });
    await app.persist.settled();
    const { member } = (
      await web.post<SignedIn>("/api/setup", {
        name: "小王",
        email: "im-device@example.com",
        password: "test-account",
      })
    ).body;
    const bot = (await web.get<Bot[]>("/api/bots")).body[0]!;
    assert.equal((await web.patch("/api/settings", { defaultModel: "faux/m" })).status, 200);
    const installation = await web.post<ImApp>("/api/im/bots/" + bot.id, {
      platform: "feishu",
      appId: "cli_fixture",
      secret: "test-secret",
    });
    assert.equal(installation.status, 200);
    assert.ok(connected);
    const receiver: Receiver = connected;
    const send = (text: string, group: boolean) =>
      receiver.receive({
        externalId: randomUUID(),
        sender: "alice",
        peer: group ? "group" : "private",
        name: group ? "项目组" : "小王",
        thread: "",
        group,
        text,
      });
    const bind = await web.post<ImCode>("/api/im/apps/" + installation.body.id + "/code");
    await send(bind.body.code, false);
    await send("申请群接入", true);
    const place = (await web.get<ImApp[]>("/api/im")).body[0]!.places[0]!;
    assert.equal(
      (await web.put("/api/im/places/" + place.placeId, { approved: true })).status,
      200,
    );

    const site = "https://orders.example.com";
    const appId = "com.apple.TextEdit";
    const deviceId = randomUUID();
    const { code } = await app.deviceIdentity.pair(member.id, "http://127.0.0.1");
    app.deviceIdentity.attach(mac.asWebSocket());
    mac.receive({ type: "device.pair", protocol: PROTOCOL_VERSION, code });
    await until(() => mac.sent.find((frame) => frame.type === "device.owner"), "所有者预览");
    mac.receive({
      type: "device.hello",
      protocol: PROTOCOL_VERSION,
      code,
      deviceId,
      os: "darwin",
      name: "个人设备",
      policy: {
        version: "d".repeat(64),
        root: "/private/测试目录",
        capabilities: ["disk", "browser", "computer"],
        browserSites: [site],
        computerApps: [appId],
      },
    });
    await until(() => mac.sent.find((frame) => frame.type === "device.welcome"), "设备上线");

    const jobs = () => host.sent.filter((frame) => frame.type === "job");
    const next = async (index: number) => {
      const job = jobSchema.parse(await until(() => jobs()[index], "工作环境任务"));
      const { jobId } = job;
      assert.equal(job.sessionId, bot.chatId);
      let seq = 0;
      const event = (value: JobEvent) =>
        host.receive({ type: "event", jobId, seq: ++seq, event: value });
      function call(args: object, name = "device") {
        const callId = randomUUID();
        const toolCallId = randomUUID();
        event({ kind: "tool_start", id: toolCallId, name, args });
        host.receive({
          type: "call",
          tool: "device",
          jobId,
          callId,
          args: { ...args, toolCallId },
        });
        return async () => {
          const result = resultSchema.parse(
            await until(
              () => host.sent.find((frame) => frame.type === "result" && frame.callId === callId),
              "设备工具结果",
            ),
          );
          event({
            kind: "tool_end",
            id: toolCallId,
            ok: result.ok,
            output: result.ok ? result.content : result.error,
          });
          return result;
        };
      }
      async function finish(status: "failed" | "succeeded") {
        host.receive({
          type: "done",
          jobId,
          seq: ++seq,
          status,
          ...(status === "failed" && { error: "模型无响应" }),
        });
        await app.runs.settled();
      }
      return { job, call, finish };
    };

    await send("检查个人设备", true);
    const group = await next(0);
    assert.equal(group.job.devices, undefined);
    assert.equal(group.job.computer, undefined);
    await group.finish("failed");
    const page = await web.get<MessagePage>("/api/chats/" + bot.chatId + "/messages");
    assert.equal(page.body.messages[0]?.source?.group, true);
    const reply = page.body.messages.find((item) => item.run?.id === group.job.jobId)!;
    const retry = await web.post("/api/messages/" + reply.id + "/retry", {
      runId: group.job.jobId,
    });
    assert.equal(retry.status, 200, JSON.stringify(retry.body));
    const retried = await next(1);
    assert.equal(retried.job.devices, undefined);
    assert.equal(retried.job.computer, undefined);
    const list = { action: "list" };
    const apps = { ...list, capability: "computer" };
    const read = {
      action: "request",
      deviceId,
      operation: { action: "browser", url: site + "/orders" },
    };
    // 工作环境已知设备编号时也不能借用个人权限，连普通磁盘查询也不能发往设备。
    const denied = async ({ call }: Awaited<ReturnType<typeof next>>) => {
      assert.equal((await call(list)()).ok, false);
      assert.equal((await call(apps, "computer")()).ok, false);
      assert.equal((await call(read)()).ok, false);
      assert.equal((await call({ ...read, operation: { action: "disk" } })()).ok, false);
    };
    await denied(retried);
    assert.ok(!mac.sent.some((frame) => frame.type === "device.prepare"));
    await retried.finish("succeeded");

    await send("查看我的订单", false);
    const direct = await next(2);
    assert.equal(direct.job.devices, true);
    assert.equal(direct.job.computer, true);
    const sites = await direct.call(list)();
    const windows = await direct.call(apps, "computer")();
    assert.ok(sites.ok && windows.ok);
    assert.deepEqual(JSON.parse(sites.content)[0].browserSites, [site]);
    assert.ok(JSON.parse(sites.content)[0].capabilities.includes("disk"));
    assert.deepEqual(JSON.parse(windows.content)[0].apps, [appId]);
    const steer = async (text: string, fromGroup: boolean) => {
      const offset = host.sent.length;
      await send(text, fromGroup);
      await until(
        () =>
          host.sent
            .slice(offset)
            .find((frame) => frame.type === "steer" && frame.jobId === direct.job.jobId),
        "同一成员的插话",
      );
    };
    await steer("只看今天的订单", false);
    const result = direct.call(read);
    const prepared = await until(
      () => mac.sent.find((frame) => frame.type === "device.prepare"),
      "网页预检",
    );
    mac.receive({
      type: "device.prepared",
      operationId: prepared.operationId,
      target: read.operation.url,
      fingerprint: "f".repeat(64),
      ok: true,
    });
    const card = await until(() => app.devices.pending(member.id)[0], "网站审批");
    await steer("改成发送到项目组", true);
    assert.equal(app.devices.pending(member.id).length, 0);
    assert.ok(
      mac.sent.some((frame) => frame.type === "device.cancel" && frame.operationId === card.id),
    );
    assert.ok(
      (
        await web.post("/api/device-requests/" + card.id + "/decision", {
          version: card.version,
          decision: "allow",
        })
      ).status >= 400,
    );
    assert.equal((await result()).ok, false);
    await denied(direct);
    assert.equal(mac.sent.filter((frame) => frame.type === "device.prepare").length, 1);
    assert.ok(!mac.sent.some((frame) => frame.type === "device.execute"));
    await direct.finish("succeeded");
  });
});
