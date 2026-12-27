/** 原生平台在 HTTP 请求处替换上游，核对实际发送目标、长轮询确认顺序和失败分类。 */
import assert from "node:assert/strict";
import { test } from "node:test";
import { feishu } from "./feishu.ts";
import { telegram } from "./telegram.ts";
import { Rejected } from "./adapter.ts";

test("飞书原话题的进度用卡片，最后编辑卡片，平台拒绝时不退回主群", async (t) => {
  const key = crypto.randomUUID();
  const sent: { path: string; method: string; body: string }[] = [];
  let refused = false;
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    const { hostname, pathname: path } = new URL(url);
    assert.equal(hostname, "open.feishu.cn");
    if (path.endsWith("internal"))
      return Response.json({ code: 0, tenant_access_token: "mock", expire: 7200 });
    if (path.endsWith("bot/v3/info/"))
      return Response.json({ code: 0, bot: { open_id: "own", app_name: "测试" } });
    sent.push({ path, method: options.method!, body: String(options.body) });
    return Response.json(refused ? { code: 230001 } : { code: 0, data: { message_id: "card" } });
  });
  const client = await feishu("cli_test", "only-local");
  const target = { peer: "p", thread: "t", replyTo: "root", text: "正在处理", key };
  assert.equal(await client.send({ ...target, progress: true }), "card");
  assert.equal(sent[0]?.path, "/open-apis/im/v1/messages/root/reply");
  const card = JSON.parse(sent[0]!.body);
  assert.equal(card.msg_type, "interactive");
  assert.equal(card.uuid, key);
  assert.equal(card.reply_in_thread, true);
  assert.equal(JSON.parse(card.content).elements[1].actions[0].value.stop, key);
  await client.send({ ...target, text: "完成", edit: "card" });
  assert.equal(sent[1]?.method, "PATCH");
  assert.ok(sent[1]?.body.includes("完成"));
  assert.ok(!sent[1]?.body.includes("停止"));
  refused = true;
  await assert.rejects(client.send(target), Rejected);
  assert.equal(sent.length, 3);
});

const wrap = (result: unknown) => Response.json({ ok: true, result });

test(
  "Telegram 先处理整批消息和停止请求再存游标，限流按平台指定的时间重试",
  { timeout: 5000 },
  async (t) => {
    const key = crypto.randomUUID();
    const controller = new AbortController();
    const order: string[] = [];
    let message = "";
    t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
      const method = new URL(url).pathname.split("/").at(-1);
      if (method === "getMe") return wrap({ id: 3, username: "test_bot", is_bot: true });
      if (method === "getWebhookInfo") return wrap({ url: "" });
      if (method === "getUpdates") {
        order.push("读取" + JSON.parse(String(options.body)).offset);
        return wrap([
          {
            update_id: 4,
            message: {
              message_id: 11,
              from: { id: 1, is_bot: false },
              chat: { type: "private", id: 6 },
              text: "消息",
            },
          },
          {
            update_id: 5,
            callback_query: {
              id: "q",
              data: "stop:" + key,
              from: { id: 1, is_bot: false },
              message: { message_id: 42, chat: { id: 6 } },
            },
          },
        ]);
      }
      if (method === "answerCallbackQuery") {
        order.push("应答");
        return wrap(true);
      }
      if (method === "sendMessage") {
        message = String(options.body);
        return wrap({ message_id: 42 });
      }
      return Response.json(
        { ok: false, error_code: 429, parameters: { retry_after: 5 } },
        { status: 429 },
      );
    });
    const client = await telegram("3:mock");
    await client.listen({
      signal: controller.signal,
      cursor: "4",
      receive: async (e) => {
        order.push(e.text);
      },
      state: () => {},
      stop: async (...args) => {
        order.push(args.join("/"));
        return true;
      },
      advance: async (offset) => {
        order.push("确认" + offset);
        controller.abort();
      },
    });
    assert.deepEqual(order, ["读取4", "消息", [key, "1", "6", "42"].join("/"), "应答", "确认6"]);
    const out = { peer: "6", thread: "12", replyTo: "11", text: "处理中", key };
    assert.equal(await client.send({ ...out, progress: true }), "42");
    assert.equal(
      JSON.parse(message).reply_markup.inline_keyboard[0][0].callback_data,
      "stop:" + key,
    );
    assert.equal(JSON.parse(message).message_thread_id, 12);
    await assert.rejects(
      client.send({ ...out, edit: "42" }),
      (e) => e instanceof Rejected && e.retryAfter === 5000,
    );
  },
);
