/**
 * 只在验签通过后解释回调内容。Twilio 按对外 URL 验签，企微同时核对企业和应用，
 * A2A 的发送人由独立令牌决定，忽略对端自报的身份。
 */
import { createHmac, randomUUID } from "node:crypto";
import { decrypt, getSignature } from "@wecom/crypto";
import { XMLParser } from "fast-xml-parser";
import { z } from "zod";
import type { ChannelKey } from "@minibot/protocol/api";
import { request, Rejected, type Receiver } from "./adapter.ts";
import {
  accept,
  channel,
  hash,
  json,
  matches,
  post,
  ready,
  textOnly,
  type Fields,
} from "./transport.ts";

const deny = () => new Response(null, { status: 403 });
const lineEvents = z.object({
  events: z.array(
    z.object({
      type: z.string(),
      source: z
        .object({
          type: z.enum(["group", "user", "room"]),
          groupId: z.string().optional(),
          roomId: z.string().optional(),
          userId: z.string().optional(),
        })
        .optional(),
      message: z
        .object({
          id: z.string(),
          type: z.string(),
          text: z.string().optional(),
          fileName: z.string().optional(),
          quotedMessageId: z.string().optional(),
          mention: z
            .object({ mentionees: z.array(z.object({ isSelf: z.boolean().optional() })) })
            .optional(),
        })
        .optional(),
    }),
  ),
});
function line(f: Fields, get: () => Receiver) {
  const token = f("LINE_CHANNEL_ACCESS_TOKEN");
  return channel("line", f("LINE_CHANNEL_SECRET"), {
    listen: ready,
    async hook(req) {
      const raw = await req.text();
      const sig = createHmac("sha256", f("LINE_CHANNEL_SECRET")).update(raw).digest("base64");
      if (!matches(req.headers.get("x-line-signature"), sig)) return deny();
      for (const { type, source: s, message: m } of lineEvents.parse(JSON.parse(raw)).events) {
        if (type !== "message" || !s?.userId || !m) continue;
        const peer = s.type === "user" ? s.userId : (s.groupId ?? s.roomId);
        if (!peer) continue;
        await accept(get(), {
          peer,
          group: s.type !== "user",
          sender: s.userId,
          externalId: m.id,
          text: m.text ?? "",
          mentioned: !!m.mention?.mentionees.some((a) => a.isSelf),
          ...(m.quotedMessageId && { quote: m.quotedMessageId }),
          ...(["image", "file", "audio", "video"].includes(m.type) && {
            media: [{ key: m.id, name: m.fileName ?? m.type, image: m.type === "image" }],
          }),
        });
      }
      return new Response("ok");
    },
    async send(o) {
      textOnly(o.file);
      const init = post({ to: o.peer, messages: [{ type: "text", text: o.text }] }, token);
      const result = await json("https://api.line.me/v2/bot/message/push", init);
      return z.object({ sentMessages: z.array(z.object({ id: z.string() })) }).parse(result)
        .sentMessages[0]!.id;
    },
    async download(k) {
      return request(
        "https://api-data.line.me/v2/bot/message/" + encodeURIComponent(k) + "/content",
        { headers: { authorization: "Bearer " + token } },
      );
    },
  });
}
function sms(f: Fields, get: () => Receiver) {
  const account = f("ACCOUNT_SID"),
    token = f("AUTH_TOKEN"),
    number = f("NUMBER");
  const url = new URL(f("PUBLIC_URL"));
  if (
    url.protocol !== "https:" ||
    url.search ||
    url.hash ||
    !/^AC[\da-f]{32}$/i.test(account) ||
    !/^\+\d{5,16}$/.test(number)
  )
    throw new Rejected("请检查 Twilio 账号、国际号码和完整 HTTPS 回调地址");
  return channel("sms", account + "/" + number, {
    listen: ready,
    async hook(req) {
      const form = new URLSearchParams(await req.text());
      if (form.size !== new Set(form.keys()).size) return deny();
      const body =
        url.href +
        [...form.keys()]
          .toSorted()
          .map((k) => k + form.get(k))
          .join("");
      if (
        !matches(
          req.headers.get("x-twilio-signature"),
          createHmac("sha1", token).update(body).digest("base64"),
        )
      )
        return deny();
      const m = z
        .object({
          From: z.string().regex(/^\+\d+$/),
          To: z.literal(number),
          AccountSid: z.literal(account),
          Body: z.string(),
          MessageSid: z.string(),
        })
        .parse(Object.fromEntries(form));
      await accept(get(), { sender: m.From, peer: m.From, externalId: m.MessageSid, text: m.Body });
      return new Response("<Response/>", { headers: { "content-type": "text/xml" } });
    },
    async send(o) {
      textOnly(o.file);
      const result = await json(
        "https://api.twilio.com/2010-04-01/Accounts/" + account + "/Messages.json",
        {
          method: "POST",
          headers: {
            authorization: "Basic " + Buffer.from(account + ":" + token).toString("base64"),
          },
          body: new URLSearchParams({ From: number, To: o.peer, Body: o.text }),
        },
      );
      return z.object({ sid: z.string() }).parse(result).sid;
    },
  });
}
const xml = new XMLParser({
  parseTagValue: false,
  processEntities: false,
  ignoreDeclaration: true,
});
function wecom(f: Fields, get: () => Receiver) {
  const corp = f("WECOM_CALLBACK_CORP_ID"),
    agent = f("WECOM_CALLBACK_AGENT_ID"),
    aes = f("WECOM_CALLBACK_ENCODING_AES_KEY");
  if (!/^\d+$/.test(agent) || aes.length !== 43)
    throw new Rejected("请检查 AgentId 和 EncodingAESKey");
  const base = "https://qyapi.weixin.qq.com/cgi-bin/";
  return channel("wecom_callback", corp + ":" + agent, {
    listen: ready,
    async hook(req) {
      const q = new URL(req.url).searchParams;
      const time = q.get("timestamp") ?? "",
        nonce = q.get("nonce") ?? "";
      if (!/^\d+$/.test(time) || Math.abs(Number(time) - Date.now() / 1000) > 300 || !nonce)
        return deny();
      const data =
        req.method === "GET"
          ? q.get("echostr")
          : z.object({ xml: z.object({ Encrypt: z.string() }) }).parse(xml.parse(await req.text()))
              .xml.Encrypt;
      if (
        !data ||
        !matches(q.get("msg_signature"), getSignature(f("WECOM_CALLBACK_TOKEN"), time, nonce, data))
      )
        return deny();
      const env = decrypt(aes, data);
      if (env.id !== corp) return deny();
      if (req.method === "GET") return new Response(env.message);
      const item = z
        .object({
          xml: z.object({
            ToUserName: z.literal(corp),
            FromUserName: z.string(),
            AgentID: z.literal(agent),
            MsgId: z.string().optional(),
            Content: z.string().optional(),
            MsgType: z.string(),
          }),
        })
        .parse(xml.parse(env.message)).xml;
      if (item.MsgType === "text" && item.MsgId && item.Content)
        await accept(get(), {
          sender: item.FromUserName,
          peer: item.FromUserName,
          externalId: item.MsgId,
          text: item.Content,
        });
      return new Response("success");
    },
    async send(o) {
      textOnly(o.file);
      const q = new URLSearchParams({ corpid: corp, corpsecret: f("WECOM_CALLBACK_CORP_SECRET") });
      const access = z
        .object({ access_token: z.string() })
        .parse(await json(base + "gettoken?" + q));
      const response = z
        .object({
          errcode: z.number(),
          msgid: z.string().optional(),
          invaliduser: z.string().optional(),
        })
        .parse(
          await json(
            base + "message/send?access_token=" + encodeURIComponent(access.access_token),
            post({
              touser: o.peer,
              agentid: Number(agent),
              msgtype: "text",
              text: { content: o.text },
            }),
          ),
        );
      if (response.errcode || response.invaliduser)
        throw new Rejected("企微应用发送失败，请检查可见范围");
      return response.msgid ?? o.key;
    },
  });
}
const rpc = z.object({
  id: z.union([z.string(), z.number()]),
  jsonrpc: z.literal("2.0"),
  method: z.enum(["message/send", "SendMessage"]),
  params: z.object({
    message: z.object({
      messageId: z.string().min(1).max(256),
      contextId: z.string().max(256).optional(),
      parts: z.array(z.object({ text: z.string() })).min(1),
    }),
  }),
});
function a2a(f: Fields, get: () => Receiver) {
  const peers = Object.entries(
    z
      .record(z.string().regex(/^[\w.-]{1,64}$/), z.string().regex(/^[!-~]{32,512}$/))
      .parse(JSON.parse(f("PEERS"))),
  );
  if (!peers.length || new Set(peers.map(([, v]) => v)).size !== peers.length)
    throw new Rejected("请为每位对端单独配置令牌");
  const pending = new Map<string, (answer?: string) => void>();
  const activeContexts = new Set<string>();
  return channel("a2a", JSON.stringify(peers), {
    listen: ready,
    async hook(req) {
      const peer = peers.find(([, v]) =>
        matches(req.headers.get("authorization"), "Bearer " + v),
      )?.[0];
      if (!peer) return deny();
      const {
        id,
        params: { message: m },
        method,
      } = rpc.parse(await req.json());
      const key = hash(JSON.stringify([peer, m.contextId, m.messageId]));
      // 同一会话的插话会并入当前任务，只产生一条最终答复，不能同时挂起两个请求。
      const context = JSON.stringify([peer, m.contextId ?? ""]);
      if (activeContexts.has(context) || pending.size >= 64)
        return new Response(null, { status: 409 });
      activeContexts.add(context);
      const receiver = get();
      const signal = AbortSignal.any([req.signal, receiver.signal, AbortSignal.timeout(600000)]);
      const result = new Promise<string | undefined>((done) => pending.set(key, done));
      const end = () => pending.get(key)?.();
      signal.addEventListener("abort", end, { once: true });
      try {
        const body = m.parts
          .map((p) => p.text)
          .join("\n")
          .trim();
        if (!body || signal.aborted) return new Response(null, { status: 400 });
        await accept(receiver, {
          sender: peer,
          peer,
          externalId: key,
          thread: m.contextId ?? "",
          text: body,
        });
        const text = await result;
        if (!text) return new Response(null, { status: 504 });
        const message = {
          messageId: randomUUID(),
          contextId: m.contextId ?? randomUUID(),
          role: method === "SendMessage" ? "ROLE_AGENT" : "agent",
          parts: [method === "SendMessage" ? { text } : { kind: "text", text }],
        };
        return Response.json({
          jsonrpc: "2.0",
          id,
          result: method === "SendMessage" ? { message } : { kind: "message", ...message },
        });
      } finally {
        pending.delete(key);
        activeContexts.delete(context);
        signal.removeEventListener("abort", end);
      }
    },
    async send(o) {
      textOnly(o.file);
      const finish = o.replyTo ? pending.get(o.replyTo) : undefined;
      if (!finish) throw new Rejected("A2A 请求已结束");
      finish(o.text);
      pending.delete(o.replyTo!);
      return o.key;
    },
  });
}
/** 回调只在当前连接的监听期间生效。 */
export function callback(key: ChannelKey, f: Fields) {
  let receiver: Receiver | undefined;
  function get() {
    if (!receiver || receiver.signal.aborted) throw new Error("连接已停止");
    return receiver;
  }
  const factory = { line, sms, wecom_callback: wecom, a2a };
  if (!Object.hasOwn(factory, key)) throw new Error("未知平台");
  const adapter = factory[key as keyof typeof factory](f, get);
  return {
    ...adapter,
    async listen(r: Receiver) {
      receiver = r;
      try {
        await adapter.listen(r);
      } finally {
        receiver = undefined;
      }
    },
  };
}
