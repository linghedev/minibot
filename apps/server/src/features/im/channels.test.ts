/**
 * 使用回环地址和厂商 SDK 的事件入口验证连接，不读取个人配置，不访问外部平台。
 */
import assert from "node:assert/strict";
import { test, type TestContext } from "node:test";
import { createServer } from "node:http";
import { EventEmitter, once } from "node:events";
import { mkdtemp, rm, mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { WebSocketServer } from "ws";
import { DWClient, TOPIC_ROBOT } from "dingtalk-stream";
import { WSClient } from "@wecom/aibot-node-sdk";
import { QQBot } from "@tencent-connect/qqbot-nodejs";
import { SlackAdapter } from "@chat-adapter/slack";
import { Client, Events } from "discord.js";
import type { ChatInstance } from "chat";
import { connectChannel } from "./channels.ts";
import { selfHosted } from "./hosted.ts";
import { type Adapter, type Incoming } from "./adapter.ts";
import { registerDevice } from "./device.ts";
import { weixin } from "./weixin.ts";

function event<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

function start(t: TestContext, client: Adapter, cursor: string | null = null) {
  const control = new AbortController();
  const events: Incoming[] = [];
  const first = event<Incoming>();
  const ready = event<void>();
  const advanced = event<string>();
  const task = client
    .listen({
      cursor,
      signal: control.signal,
      advance: async (value) => advanced.resolve(value),
      state: (r) => {
        if (r) ready.resolve();
      },
      receive: async (e) => {
        events.push(e);
        first.resolve(e);
      },
    })
    .catch((err: unknown) => {
      if (!control.signal.aborted) throw err;
    });
  t.after(async () => {
    control.abort();
    await task;
  });
  return {
    events,
    first: first.promise,
    ready: Promise.race([ready.promise, task]),
    advanced: advanced.promise,
    control,
  };
}
async function server(t: TestContext) {
  const http = createServer();
  http.listen(0, "127.0.0.1");
  await once(http, "listening");
  const address = http.address();
  if (!address || typeof address === "string") throw new Error("缺少测试端口");
  const ws = new WebSocketServer({ server: http });
  t.after(() => {
    for (const s of ws.clients) s.terminate();
    ws.close();
    http.closeAllConnections();
    http.close();
  });
  return { url: "http://127.0.0.1:" + address.port, http, ws };
}
test(
  "ntfy 读取专用配置，用上次游标恢复；不能从网页传入服务器地址",
  { timeout: 6000 },
  async (t) => {
    const prev = process.env.MINIBOT_HOME;
    const dir = await mkdtemp(join(tmpdir(), "minibot-ntfy-"));
    process.env.MINIBOT_HOME = dir;
    t.after(async () => {
      if (prev) process.env.MINIBOT_HOME = prev;
      else delete process.env.MINIBOT_HOME;
      await rm(dir, { recursive: true, force: true });
    });
    await assert.rejects(connectChannel("ntfy", "../bot"), /编号无效/);
    await assert.rejects(connectChannel("ntfy", "demo", { URL: "http://localhost" }), /服务器配置/);
    await assert.rejects(connectChannel("ntfy", "demo"), /config.json/);
    const { url, http } = await server(t);
    const path = join(dir, "im", "demo", "ntfy");
    await mkdir(path, { recursive: true });
    await writeFile(
      join(path, "config.json"),
      JSON.stringify({ URL: url, TOPIC: "one", TOKEN: "token" }),
    );
    http.on("request", (req, res) => {
      assert.equal(req.url, "/one/json?since=80");
      assert.equal(req.headers.authorization, "Bearer token");
      res.write(JSON.stringify({ event: "open" }) + "\n");
      res.write(
        JSON.stringify({ event: "message", title: "任务", message: "完成", id: "81" }) + "\n",
      );
    });
    const client = await connectChannel("ntfy", "demo");
    const run = start(t, client, "80");
    assert.equal((await run.first).text, "任务\n完成");
    assert.equal(await run.advanced, "81");
    await assert.rejects(
      client.send({ peer: "one", thread: "", key: "out", text: "测试" }),
      /不支持回复/,
    );
  },
);
test("Home Assistant 完成授权、订阅，仅接收列出的实体", { timeout: 5000 }, async (t) => {
  const { url, ws } = await server(t);
  ws.on("connection", (s) => {
    s.send(JSON.stringify({ type: "auth_required" }));
    s.on("message", (raw) => {
      const command = JSON.parse(raw.toString());
      if (command.type === "auth") {
        assert.equal(command.access_token, "private");
        s.send(JSON.stringify({ type: "auth_ok" }));
        return;
      }
      assert.equal(command.event_type, "state_changed");
      s.send(JSON.stringify({ type: "result", id: 1, success: true }));
      for (const entity_id of ["lock.door", "light.kitchen"])
        s.send(
          JSON.stringify({
            type: "event",
            id: 1,
            event: {
              event_type: "state_changed",
              context: { id: "abc" },
              data: { entity_id, new_state: { state: "on" } },
            },
          }),
        );
    });
  });
  const f: Record<string, string> = { URL: url, TOKEN: "private", ENTITIES: "light.kitchen" };
  const run = start(t, await selfHosted("homeassistant", (k) => f[k]!));
  await run.ready;
  assert.equal((await run.first).peer, "light.kitchen");
});
test("Mattermost 接收点名并回到原话题，忽略自己和普通群消息", { timeout: 5000 }, async (t) => {
  const { url, http, ws } = await server(t);
  http.on("request", (req, res) => {
    assert.equal(req.headers.authorization, "Bearer secret");
    if (req.url === "/api/v4/users/me") {
      res.end(JSON.stringify({ id: "self", username: "demo" }));
      return;
    }
    assert.equal(req.url, "/api/v4/posts");
    let body = "";
    req.on("data", (b) => {
      body += b;
    });
    req.on("end", () => {
      assert.equal(JSON.parse(body).root_id, "topic");
      res.end(JSON.stringify({ id: "out" }));
    });
  });
  ws.on("connection", (s) =>
    s.on("message", (raw) => {
      assert.equal(JSON.parse(raw.toString()).data.token, "secret");
      s.send(JSON.stringify({ seq_reply: 1, status: "OK" }));
      for (const [sender, text] of [
        ["self", "/bot 忽略"],
        ["u", "普通聊天"],
        ["u", "/bot 汇报"],
      ])
        s.send(
          JSON.stringify({
            event: "posted",
            data: {
              channel_type: "P",
              post: JSON.stringify({
                id: "m",
                user_id: sender,
                channel_id: "g",
                root_id: "topic",
                message: text,
              }),
            },
          }),
        );
    }),
  );
  const client = await selfHosted("mattermost", (k) => (k === "URL" ? url : "secret"));
  const run = start(t, client);
  const e = await run.first;
  assert.equal(e.text, "汇报");
  assert.equal(e.thread, "topic");
  assert.equal(await client.send({ ...e, key: "id", text: "已处理" }), "out");
});
test(
  "微信私聊按上下文回复，下一次监听恢复游标和上一次收到的回复令牌",
  { timeout: 5000 },
  async (t) => {
    const fields: Record<string, string> = {
      TOKEN: "token",
      BASE_URL: "https://ilinkai.weixin.qq.com",
      BOT_ID: "mybot",
    };
    const make = () => weixin((k) => fields[k]!);
    assert.throws(
      () => weixin((k) => (k === "BASE_URL" ? "http://127.0.0.1" : fields[k]!)),
      /服务地址无效/,
    );
    const message = {
      message_type: 1,
      message_id: 1,
      context_token: "ctx",
      from_user_id: "alice",
      item_list: [{ type: 1, text_item: { text: "问题" } }],
    };
    t.mock.method(globalThis, "fetch", async (u: string, opts: RequestInit) => {
      const body = JSON.parse(String(opts.body));
      if (u.endsWith("sendmessage")) {
        assert.equal(body.msg.context_token, "ctx");
        assert.equal(body.msg.to_user_id, "alice");
        return Response.json({ ret: 0 });
      }
      if (body.get_updates_buf === "next") {
        await new Promise<void>((done) =>
          opts.signal?.addEventListener("abort", () => done(), { once: true }),
        );
        throw new Error("已断开");
      }
      return Response.json({
        ret: 0,
        msgs: [{ ...message, group_id: "grp" }, { ...message, message_type: 2 }, message],
        get_updates_buf: "next",
      });
    });
    const run = start(t, make());
    const item = await run.first;
    const saved = await run.advanced;
    run.control.abort();
    assert.equal(run.events.length, 1);
    assert.equal(item.text, "问题");
    const next = make();
    start(t, next, saved);
    assert.equal(await next.send({ ...item, key: "reply", text: "答复" }), "reply");
    await assert.rejects(next.send({ ...item, peer: "other", key: "x" }), /回复上下文/);
  },
);
test("扫码只向网页展示授权地址，拒绝站外跳转并可取消轮询", async (t) => {
  let address = "https://work.weixin.qq.com/confirm";
  const ctrl = new AbortController();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ data: { auth_url: address, scode: "secret" } }),
  );
  const run = () =>
    registerDevice(
      "wecom",
      ctrl.signal,
      (qr) => {
        assert.equal(qr.url, address);
        assert.equal(JSON.stringify(qr).includes("secret"), false);
        ctrl.abort();
      },
      async () => "",
    );
  address = "https://work.weixin.qq.com.example.org/";
  await assert.rejects(run(), /授权地址无效/);
  address = "https://work.weixin.qq.com/confirm";
  await assert.rejects(run(), { name: "AbortError" });
});
test(
  "钉钉 Stream 只接收被点名的群消息，落库后确认并通过机器人接口回群",
  { timeout: 5000 },
  async (t) => {
    const acks: string[] = [];
    t.mock.method(DWClient.prototype, "connect", async function (this: DWClient) {
      this.connected = true;
      for (const value of [false, true])
        this.emit(TOPIC_ROBOT, {
          headers: { messageId: String(value) },
          data: JSON.stringify({
            msgId: "m",
            conversationId: "chat",
            conversationType: "2",
            senderStaffId: "alice",
            text: { content: "报告" },
            isInAtList: value,
          }),
        });
    });
    t.mock.method(DWClient.prototype, "disconnect", () => {});
    t.mock.method(DWClient.prototype, "socketCallBackResponse", (id: string) => acks.push(id));
    t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
      if (url.endsWith("/accessToken")) return Response.json({ accessToken: "token" });
      assert.equal(JSON.parse(String(opts.body)).openConversationId, "chat");
      return Response.json({ processQueryKey: "receipt" });
    });
    const d = await connectChannel("dingtalk", "demo", {
      DINGTALK_CLIENT_ID: "app",
      DINGTALK_CLIENT_SECRET: "secret",
    });
    const run = start(t, d);
    await run.ready;
    assert.deepEqual(acks, ["false", "true"]);
    assert.equal(run.events.length, 1);
    assert.equal(await d.send({ ...(await run.first), key: "r", text: "回复" }), "receipt");
  },
);
test("企业微信长连接按机器人编号隔离，群里可回复到对应会话", { timeout: 5000 }, async (t) => {
  t.mock.method(WSClient.prototype, "connect", function (this: WSClient) {
    this.emit("authenticated");
    for (const aibotid of ["other", "client"])
      this.emit("message", {
        headers: { req_id: "id" },
        body: {
          msgid: aibotid,
          aibotid,
          from: { userid: "u" },
          chattype: "group",
          chatid: "g",
          msgtype: "text",
          text: { content: "内容" },
        },
      });
    return this;
  });
  t.mock.method(WSClient.prototype, "disconnect", () => {});
  t.mock.method(WSClient.prototype, "sendMessage", async (peer: string) => {
    assert.equal(peer, "g");
    return { headers: { req_id: "sent" } };
  });
  const d = await connectChannel("wecom", "demo", {
    WECOM_BOT_ID: "client",
    WECOM_SECRET: "secret",
  });
  const run = start(t, d);
  const item = await run.first;
  assert.equal(item.externalId, "client");
  assert.equal(await d.send({ ...item, key: "out", text: "回复" }), "sent");
});
test("QQ 群回复使用群编号和原消息编号", async (t) => {
  t.mock.method(QQBot.prototype, "sendText", async (target: unknown) => {
    assert.deepEqual(target, { scope: "group", targetId: "g", msgId: "prior" });
    return { id: "out" };
  });
  const client = await connectChannel("qqbot", "demo", {
    QQ_APP_ID: "1234",
    QQ_CLIENT_SECRET: "secret",
  });
  assert.equal(
    await client.send({ key: "id", peer: "g:g", replyTo: "prior", thread: "", text: "内容" }),
    "out",
  );
});
test("Slack 的原始频道和话题分别保存，回发使用相同线程", { timeout: 5000 }, async (t) => {
  t.mock.method(
    SlackAdapter.prototype,
    "initialize",
    async function (this: SlackAdapter, chat: ChatInstance) {
      Object.defineProperty(this, "botUserId", { value: "self" });
      const message = this.parseMessage({
        type: "message",
        channel: "C123",
        user: "U123",
        thread_ts: "100.2",
        ts: "101.3",
        text: "/bot 测试",
      });
      await chat.processMessage(this, message.threadId, message);
    },
  );
  t.mock.method(SlackAdapter.prototype, "postMessage", async (thread: string) => {
    assert.equal(thread, "slack:C123:100.2");
    return { id: "reply" };
  });
  const api = await connectChannel("slack", "demo", {
    SLACK_BOT_TOKEN: "xoxb-test",
    SLACK_APP_TOKEN: "xapp-test",
  });
  const item = await start(t, api).first;
  assert.equal(item.thread, "100.2");
  assert.equal(await api.send({ ...item, key: "x" }), "reply");
});
test("Discord 只接收点名，不自动建话题，回到已存在的原话题", { timeout: 6000 }, async (t) => {
  const urls: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, opts: RequestInit) => {
    urls.push(url);
    if (url.endsWith("/users/@me")) return Response.json({ id: "789", bot: true });
    assert.ok(opts.body instanceof FormData);
    const data = JSON.parse(String(opts.body.get("payload_json")));
    assert.deepEqual(data.allowed_mentions.parse, []);
    assert.equal(data.message_reference.message_id, "123");
    return Response.json({ id: "456" });
  });
  const close = t.mock.method(Client.prototype, "destroy");
  t.mock.method(Client.prototype, "login", async function (this: Client) {
    const emit = (key: string, data: unknown) => EventEmitter.prototype.emit.call(this, key, data);
    emit(Events.ClientReady, this);
    const msg = {
      author: { id: "999", bot: false },
      guildId: "4",
      id: "123",
      channel: {
        id: "12",
        isThread: () => true,
        parentId: "11",
        parent: { name: "项目组" },
        name: "进度",
      },
      content: "普通聊天",
      mentions: { users: new Set() },
      attachments: [],
    };
    emit(Events.MessageCreate, msg);
    emit(Events.MessageCreate, {
      ...msg,
      content: "<@789> 汇总",
      mentions: { users: new Set(["789"]) },
    });
    return "test";
  });
  const client = await connectChannel("discord", "demo", { DISCORD_BOT_TOKEN: "test" });
  const run = start(t, client);
  await run.ready;
  const e = await run.first;
  assert.equal(run.events.length, 1);
  assert.equal(e.text, "汇总");
  assert.equal(e.peer, "11");
  assert.equal(e.name, "项目组");
  assert.equal(e.thread, "12");
  assert.equal(e.topic, "进度");
  assert.equal(urls.length, 1);
  assert.equal(await client.send({ ...e, replyTo: e.externalId, key: "job" }), "456");
  assert.equal(urls[1], "https://discord.com/api/v10/channels/12/messages");
  run.control.abort();
  await new Promise<void>((done) => setImmediate(done));
  assert.equal(close.mock.callCount(), 1);
});
