/** 通过真实的签名校验和消息解析，检查平台作用域、群入口、短期请求与回复的关联。 */
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { test, type TestContext } from "node:test";
import { encrypt, getSignature } from "@wecom/crypto";
import type { Adapter, Incoming } from "./adapter.ts";
import { callback } from "./callbacks.ts";
import { chatSdk } from "./chat-sdk.ts";

async function listen(
  t: TestContext,
  client: Adapter,
  onReceive?: (e: Incoming) => Promise<unknown>,
) {
  const control = new AbortController();
  const received: Incoming[] = [];
  let connected!: () => void;
  const online = new Promise<void>((done) => {
    connected = done;
  });
  const task = client.listen({
    cursor: null,
    signal: control.signal,
    advance: async () => {},
    state: (ok) => {
      if (ok) connected();
    },
    receive: async (e) => {
      received.push(e);
      await onReceive?.(e);
    },
  });
  t.after(async () => {
    control.abort();
    await task;
  });
  await Promise.race([online, task]);
  return received;
}
const url = "https://minibot.example.com/im-hook/demo/";
const field = (config: Record<string, string>) => (k: string) => config[k]!;
test("LINE 只有签名正确、群里明确触发的消息可以入站，引用和附件保留", async (t) => {
  const line = callback(
    "line",
    field({ LINE_CHANNEL_SECRET: "secret", LINE_CHANNEL_ACCESS_TOKEN: "token" }),
  );
  const input = await listen(t, line);
  const source = { type: "group", groupId: "place", userId: "alice" };
  const body = JSON.stringify({
    events: [
      { type: "message", source, message: { type: "text", id: "1", text: "普通聊天" } },
      {
        type: "message",
        source,
        message: { type: "text", id: "2", text: "/bot 进度", quotedMessageId: "older" },
      },
      {
        type: "message",
        source: { type: "user", userId: "alice" },
        message: { type: "image", id: "3" },
      },
    ],
  });
  const signature = createHmac("sha256", "secret").update(body).digest("base64");
  const invoke = (v: string) =>
    line.hook!(
      new Request(url + "line", { method: "POST", body, headers: { "x-line-signature": v } }),
    );
  assert.equal((await invoke("invalid")).status, 403);
  assert.equal(input.length, 0);
  assert.equal((await invoke(signature)).status, 200);
  assert.equal(input.length, 2);
  assert.deepEqual(input[0], {
    peer: "place",
    sender: "alice",
    group: true,
    name: "place",
    externalId: "2",
    text: "进度",
    quote: "older",
    thread: "",
  });
  assert.equal(input[1]?.media?.[0]?.key, "3");
  t.mock.method(globalThis, "fetch", async (u: string, options: RequestInit) => {
    assert.equal(u, "https://api.line.me/v2/bot/message/push");
    assert.equal(JSON.parse(String(options.body)).to, "place");
    return Response.json({ sentMessages: [{ id: "out" }] });
  });
  assert.equal(await line.send({ peer: "place", thread: "", text: "答复", key: "k" }), "out");
});
test("Twilio 用公布的 HTTPS 地址和表单签名，拒绝参数重复、改号或伪造签名", async (t) => {
  const sid = "AC" + "a".repeat(32);
  const address = url + "sms";
  const client = callback(
    "sms",
    field({ ACCOUNT_SID: sid, AUTH_TOKEN: "token", NUMBER: "+12000000001", PUBLIC_URL: address }),
  );
  const input = await listen(t, client);
  const form = new URLSearchParams({
    To: "+12000000001",
    MessageSid: "SM001",
    Body: "绑定",
    From: "+12000000002",
    AccountSid: sid,
  });
  const signature = createHmac("sha1", "token")
    .update(address + "AccountSid" + sid + "Body绑定From+12000000002MessageSidSM001To+12000000001")
    .digest("base64");
  const invoke = (body: URLSearchParams) =>
    client.hook!(
      new Request("http://localhost/im-hook/demo/sms", {
        method: "POST",
        body,
        headers: { "x-twilio-signature": signature },
      }),
    );
  assert.ok((await invoke(form)).ok);
  form.set("From", "+13000000000");
  assert.equal((await invoke(form)).status, 403);
  form.append("From", "+12000000002");
  assert.equal((await invoke(form)).status, 403);
  assert.equal(input.length, 1);
  assert.equal(input[0]?.peer, "+12000000002");
});
test("企业微信回调校验签名、企业编号、时间戳，验证通过才解密消息", async (t) => {
  const aes = randomBytes(32).toString("base64").slice(0, -1);
  const client = callback(
    "wecom_callback",
    field({
      WECOM_CALLBACK_ENCODING_AES_KEY: aes,
      WECOM_CALLBACK_CORP_ID: "corp",
      WECOM_CALLBACK_AGENT_ID: "42",
      WECOM_CALLBACK_TOKEN: "private",
    }),
  );
  const input = await listen(t, client);
  function invoke(method: string, corp: string, time = String(Math.floor(Date.now() / 1000))) {
    const text =
      method === "GET"
        ? "echo"
        : "<xml><ToUserName><![CDATA[corp]]></ToUserName><FromUserName><![CDATA[alice]]></FromUserName><MsgType>text</MsgType><Content><![CDATA[你好]]></Content><AgentID>42</AgentID><MsgId>123</MsgId></xml>";
    const enc = encrypt(aes, text, corp);
    const q = new URLSearchParams({
      timestamp: time,
      nonce: "value",
      msg_signature: getSignature("private", time, "value", enc),
      echostr: enc,
    });
    return client.hook!(
      new Request(url + "wecom_callback?" + q, {
        method,
        ...(method === "POST" && { body: "<xml><Encrypt><![CDATA[" + enc + "]]></Encrypt></xml>" }),
      }),
    );
  }
  assert.equal((await invoke("GET", "wrong")).status, 403);
  assert.equal((await invoke("GET", "corp", "100")).status, 403);
  assert.equal(await (await invoke("GET", "corp")).text(), "echo");
  assert.equal((await invoke("POST", "corp")).status, 200);
  assert.equal(input[0]?.text, "你好");
});
test("A2A 使用每个对端的独立令牌，回复只交给发起的请求", { timeout: 5000 }, async (t) => {
  const a = "a".repeat(32),
    b = "b".repeat(32);
  const client = callback("a2a", field({ PEERS: JSON.stringify({ left: a, right: b }) }));
  const input = await listen(t, client, (e) =>
    client.send({
      text: e.sender,
      thread: e.thread,
      peer: e.peer,
      key: "id",
      replyTo: e.externalId,
    }),
  );
  const invoke = (token: string) =>
    client.hook!(
      new Request(url + "a2a", {
        method: "POST",
        headers: { authorization: "Bearer " + token },
        body: JSON.stringify({
          id: 1,
          jsonrpc: "2.0",
          method: "message/send",
          params: {
            message: {
              messageId: "same",
              contextId: "thread",
              parts: [{ kind: "text", text: "任务" }],
            },
          },
        }),
      }),
    );
  assert.equal((await invoke("unknown")).status, 403);
  const replies = await Promise.all([invoke(a), invoke(b)]);
  assert.notEqual(input[0]?.externalId, input[1]?.externalId);
  for (const [i, peer] of ["left", "right"].entries()) {
    const body = await replies[i]!.json();
    assert.equal(body.result.parts[0].text, peer);
  }
  await assert.rejects(
    client.send({
      peer: "left",
      key: "id",
      thread: "",
      text: "迟到",
      replyTo: input[0]!.externalId,
    }),
    /已结束/,
  );
  assert.throws(
    () => callback("a2a", field({ PEERS: JSON.stringify({ left: a, right: a }) })),
    /单独配置/,
  );
});
test(
  "WhatsApp Cloud 在同一应用中隔离号码，使用 SDK 验签和收取文本",
  { timeout: 6000 },
  async (t) => {
    const api = await chatSdk(
      "whatsapp_cloud",
      field({
        WHATSAPP_CLOUD_ACCESS_TOKEN: "token",
        WHATSAPP_CLOUD_APP_SECRET: "sign",
        WHATSAPP_CLOUD_PHONE_NUMBER_ID: "1234",
        WHATSAPP_CLOUD_VERIFY_TOKEN: "verify",
      }),
    );
    const input = await listen(t, api);
    const init = await api.hook!(
      new Request(
        url + "whatsapp_cloud?hub.mode=subscribe&hub.verify_token=verify&hub.challenge=value",
      ),
    );
    assert.equal(await init.text(), "value");
    const invoke = (number: string, key: string) => {
      const body = JSON.stringify({
        object: "whatsapp_business_account",
        entry: [
          {
            id: "w",
            changes: [
              {
                field: "messages",
                value: {
                  messaging_product: "whatsapp",
                  metadata: { phone_number_id: number },
                  messages: [
                    {
                      from: "12345678",
                      text: { body: "通知" },
                      id: "m-1",
                      timestamp: "1724000000",
                      type: "text",
                    },
                  ],
                },
              },
            ],
          },
        ],
      });
      return api.hook!(
        new Request(url + "whatsapp_cloud", {
          method: "POST",
          headers: {
            "x-hub-signature-256": "sha256=" + createHmac("sha256", key).update(body).digest("hex"),
          },
          body,
        }),
      );
    };
    assert.equal((await invoke("other", "sign")).status, 403);
    assert.equal((await invoke("1234", "bad")).status, 401);
    assert.equal((await invoke("1234", "sign")).status, 200);
    assert.equal(input.length, 1);
    assert.equal(input[0]?.text, "通知");
    assert.equal(input[0]?.group, false);
  },
);
