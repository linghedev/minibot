/**
 * 微信 iLink 只接受私聊文本。长轮询游标和最近的回复上下文一起保存，重连后不串用其他微信账号的令牌。
 * 协议字段参考腾讯发布的 iLink 文档，所有带凭证的请求都限定在微信服务域名。
 */
import { randomInt } from "node:crypto";
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import { Rejected } from "./adapter.ts";
import { accept, channel, hash, json, post, textOnly, type Fields } from "./transport.ts";

const home = "https://ilinkai.weixin.qq.com";
function origin(address: string) {
  const u = new URL(address);
  if (
    u.protocol !== "https:" ||
    u.port ||
    u.username ||
    u.password ||
    !/^ilink[a-z\d-]*\.weixin\.qq\.com$/.test(u.hostname)
  )
    throw new Rejected("微信服务地址无效");
  return u.origin;
}
function headers() {
  return {
    "iLink-App-Id": "bot",
    "iLink-App-ClientVersion": "132104",
    "X-WECHAT-UIN": Buffer.from(String(randomInt(0x100000000))).toString("base64"),
  };
}
const nonempty = z.string().min(1);
const status = z.object({
  status: nonempty,
  redirect_host: nonempty.optional(),
  bot_token: nonempty.optional(),
  ilink_bot_id: nonempty.optional(),
  baseurl: nonempty.optional(),
});
/** 只返回授权二维码。用户需要输入验证码时停下轮询，验证码随下一次状态查询提交。 */
export async function loginWeixin(
  signal: AbortSignal,
  show: (qr: { url: string; expireIn: number }) => void,
  verify: () => Promise<string>,
) {
  const start = post({ local_token_list: [] });
  const qr = z.object({ qrcode: nonempty, qrcode_img_content: nonempty }).parse(
    await json(home + "/ilink/bot/get_bot_qrcode?bot_type=3", {
      ...start,
      headers: { ...start.headers, ...headers() },
      signal,
    }),
  );
  show({ url: qr.qrcode_img_content, expireIn: 300 });
  let host = home,
    pin = "";
  while (!signal.aborted) {
    const q = new URLSearchParams({ qrcode: qr.qrcode, ...(pin && { verify_code: pin }) });
    const raw = await json(
      host + "/ilink/bot/get_qrcode_status?" + q,
      { signal, headers: headers() },
      40000,
    ).catch((e: unknown) => {
      if (e instanceof Error && e.name === "TimeoutError") return { status: "wait" };
      throw e;
    });
    const s = status.parse(raw);
    pin = "";
    if (s.status === "confirmed")
      return {
        platform: "weixin",
        fields: { BOT_ID: s.ilink_bot_id, TOKEN: s.bot_token, BASE_URL: origin(s.baseurl ?? home) },
      };
    if (s.status.includes("need_verifycode")) pin = await verify();
    else if (s.status === "scaned_but_redirect" && s.redirect_host)
      host = origin("https://" + s.redirect_host);
    else if (!["scaned", "wait"].includes(s.status)) throw new Error("微信授权已过期");
    await delay(1200, undefined, { signal });
  }
  throw new Error("已取消");
}
const cursor = z.object({ buf: z.string(), contexts: z.array(z.tuple([nonempty, nonempty])) });
const message = z.object({
  from_user_id: nonempty,
  message_id: z.union([z.number(), z.string()]).optional(),
  client_id: z.string().optional(),
  message_type: z.literal(1),
  group_id: z.string().optional(),
  context_token: nonempty,
  item_list: z.array(
    z.object({ type: z.number(), text_item: z.object({ text: z.string() }).optional() }),
  ),
});
/** 只向收到过有效上下文的微信用户发送。上下文由平台刷新，过期时等待用户重新发消息。 */
export function weixin(f: Fields) {
  const base = origin(f("BASE_URL")) + "/ilink/bot/";
  const contexts = new Map<string, string>();
  async function api(method: string, data: object, signal?: AbortSignal) {
    const init = post(
      { ...data, base_info: { channel_version: "2.4.8", bot_agent: "minibot/0.3" } },
      f("TOKEN"),
    );
    const result = await json(
      base + method,
      {
        ...init,
        headers: { ...init.headers, ...headers(), AuthorizationType: "ilink_bot_token" },
        ...(signal && { signal }),
      },
      45000,
    );
    const res = z
      .object({ ret: z.number().optional(), errcode: z.number().optional() })
      .parse(result);
    if (res.ret || res.errcode) throw new Rejected("微信请求被拒绝，请检查授权或重新扫码");
    return result;
  }
  return channel("weixin", f("BOT_ID"), {
    async listen(r) {
      const saved = r.cursor ? cursor.parse(JSON.parse(r.cursor)) : undefined;
      for (const [id, token] of saved?.contexts ?? []) contexts.set(id, token);
      let buf = saved?.buf ?? "";
      while (!r.signal.aborted) {
        const updates = z
          .object({
            msgs: z.array(z.unknown()).default([]),
            get_updates_buf: z.string().optional(),
          })
          .parse(await api("getupdates", { get_updates_buf: buf }, r.signal));
        r.state(true);
        for (const data of updates.msgs) {
          const m = message.safeParse(data).data;
          if (!m || m.group_id || m.from_user_id === f("BOT_ID")) continue;
          const sender = m.from_user_id;
          contexts.delete(sender);
          contexts.set(sender, m.context_token);
          if (contexts.size > 256) contexts.delete(contexts.keys().next().value!);
          const text = m.item_list
            .flatMap((v) => (v.type === 1 && v.text_item ? [v.text_item.text] : []))
            .join("\n");
          await accept(r, {
            peer: sender,
            sender,
            externalId: m.client_id || String(m.message_id ?? hash(JSON.stringify(data))),
            text,
          });
        }
        if (
          (updates.get_updates_buf !== undefined && updates.get_updates_buf !== buf) ||
          updates.msgs.length
        ) {
          buf = updates.get_updates_buf ?? buf;
          await r.advance(JSON.stringify({ buf, contexts: [...contexts] }));
        }
        if (!updates.msgs.length) await delay(500, undefined, { signal: r.signal });
      }
    },
    async send(o) {
      textOnly(o.file);
      const ctx = contexts.get(o.peer);
      if (!ctx) throw new Rejected("微信回复上下文已失效，请先发一条私聊消息");
      const res = await api("sendmessage", {
        msg: {
          from_user_id: "",
          to_user_id: o.peer,
          client_id: o.key,
          message_type: 2,
          message_state: 2,
          context_token: ctx,
          item_list: [{ type: 1, text_item: { text: o.text } }],
        },
      });
      z.object({ ret: z.literal(0) }).parse(res);
      return o.key;
    },
  });
}
