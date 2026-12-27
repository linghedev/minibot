/**
 * 飞书企业自建应用。SDK 负责扫码和长连接，HTTP 调用只访问固定的开放平台域名。
 * 不打印 SDK 日志，避免将请求配置、凭证或消息正文写进日志。
 */
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { type Adapter, type Incoming, Rejected, label, request } from "./adapter.ts";

const eventSchema = z.object({
  app_id: z.string().optional(),
  sender: z.object({
    sender_type: z.literal("user"),
    sender_id: z.object({ open_id: z.string().min(1) }),
  }),
  message: z.object({
    chat_type: z.enum(["p2p", "group"]),
    chat_id: z.string().min(1),
    thread_id: z.string().optional(),
    message_id: z.string().min(1),
    parent_id: z.string().optional(),
    message_type: z.enum(["text", "file", "image", "post"]),
    content: z.string(),
    mentions: z
      .array(
        z.object({
          key: z.string().min(1),
          name: z.string(),
          id: z.object({ open_id: z.string().optional() }),
        }),
      )
      .optional(),
  }),
});
const contentSchema = z.object({
  text: z.string().optional(),
  file_key: z.string().optional(),
  file_name: z.string().optional(),
  image_key: z.string().optional(),
  title: z.string().optional(),
  content: z
    .array(
      z.array(
        z.object({
          tag: z.string(),
          text: z.string().optional(),
          user_name: z.string().optional(),
          image_key: z.string().optional(),
        }),
      ),
    )
    .optional(),
});

/** 只信 mentions 中的 open_id，消息里的同名文字不会触发机器人。 */
export function parseFeishu(raw: unknown, appId: string, openId: string): Incoming | undefined {
  const data = eventSchema.safeParse(raw).data;
  if (!data || (data.app_id && data.app_id !== appId)) return;
  const msg = data.message;
  const group = msg.chat_type === "group";
  if (group && !msg.mentions?.some((m) => m.id.open_id === openId)) return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(msg.content);
  } catch {
    return;
  }
  const content = contentSchema.safeParse(parsed).data;
  if (!content) return;
  let text =
    content.text ??
    [
      content.title,
      ...(content.content ?? []).map((line) =>
        line.map((p) => p.text ?? (p.user_name ? "@" + p.user_name : "")).join(""),
      ),
    ]
      .filter(Boolean)
      .join("\n");
  for (const m of msg.mentions ?? []) text = text.replaceAll(m.key, () => "@" + label(m.name));
  const images = [content.image_key, ...(content.content ?? []).flat().map((p) => p.image_key)];
  const media = content.file_key
    ? [{ key: content.file_key, image: false, name: content.file_name ?? "附件" }]
    : images.flatMap((key) => (key ? [{ key, image: true, name: "图片.jpg" }] : []));
  if (!text.trim() && !media.length) return;
  return {
    sender: data.sender.sender_id.open_id,
    group,
    peer: msg.chat_id,
    thread: msg.thread_id ?? "",
    name: group ? "飞书群 " + msg.chat_id.slice(-6) : "飞书",
    ...(msg.thread_id && { topic: "话题 " + msg.thread_id.slice(-6) }),
    externalId: msg.message_id,
    text: text.trim(),
    ...(msg.parent_id && { quote: msg.parent_id }),
    ...(media.length && { media }),
  };
}

const buttonEvent = z.object({
  context: z.object({ open_chat_id: z.string(), open_message_id: z.string() }),
  operator: z.object({ open_id: z.string() }),
  action: z.object({ value: z.object({ stop: z.uuid() }) }),
});
function card(text: string, stop?: string) {
  return {
    config: { update_multi: true, wide_screen_mode: true },
    elements: [
      { tag: "div", text: { tag: "plain_text", content: text } },
      ...(stop
        ? [
            {
              tag: "action",
              actions: [
                {
                  tag: "button",
                  text: { tag: "plain_text", content: "停止" },
                  type: "danger",
                  value: { stop },
                },
              ],
            },
          ]
        : []),
    ],
  };
}
const envelope = z.object({ code: z.number(), data: z.unknown().optional() });
const tokenSchema = z.object({ tenant_access_token: z.string().min(1), expire: z.number() });

/** 先验证应用身份和机器人能力，再让接入向导进入绑定步骤。 */
export async function feishu(appId: string, secret: string, lark = false): Promise<Adapter> {
  const base = lark ? "https://open.larksuite.com/open-apis/" : "https://open.feishu.cn/open-apis/";
  let cached: { value: string; until: number } | undefined;
  async function token() {
    if (cached && cached.until > Date.now()) return cached.value;
    const response = await request(base + "auth/v3/tenant_access_token/internal", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ app_id: appId, app_secret: secret }),
    });
    const parsed = tokenSchema.safeParse(await response.json());
    if (!parsed.success) throw new AppError("invalid", "飞书验证失败，请核对 App ID 和 App Secret");
    cached = {
      value: parsed.data.tenant_access_token,
      until: Date.now() + (parsed.data.expire - 120) * 1000,
    };
    return cached.value;
  }
  async function call(path: string, body?: object, method = body ? "POST" : "GET") {
    const form = body instanceof FormData;
    const response = await request(base + path, {
      method,
      headers: {
        Authorization: "Bearer " + (await token()),
        ...(!form && { "Content-Type": "application/json" }),
      },
      ...(body && { body: form ? body : JSON.stringify(body) }),
    });
    if (response.status === 429) throw new Rejected("飞书限流", 10000);
    const raw: unknown = await response.json();
    const data = envelope.parse(raw);
    if (data.code === 99991663 || data.code === 99991664) {
      cached = undefined;
      throw new Rejected("飞书令牌正在刷新", 2000);
    }
    if (data.code && response.status >= 500) throw new Error("飞书发送结果不明");
    if (data.code) throw new Rejected("飞书拒绝了请求，请检查应用权限和原话题");
    return data.data ?? raw;
  }
  const me = z
    .object({ bot: z.object({ open_id: z.string().min(1), app_name: z.string() }) })
    .safeParse(await call("bot/v3/info/")).data;
  if (!me) throw new AppError("invalid", "请在飞书开放平台启用机器人能力并发布应用");
  return {
    identity: appId,
    name: label(me.bot.app_name),
    url:
      (lark
        ? "https://applink.larksuite.com/client/bot/open?appId="
        : "https://applink.feishu.cn/client/bot/open?appId=") + encodeURIComponent(appId),
    async listen(r) {
      const sdk = await import("@larksuiteoapi/node-sdk");
      if (r.signal.aborted) return;
      const loggerLevel = sdk.LoggerLevel.fatal;
      const client = new sdk.WSClient({
        appId,
        appSecret: secret,
        domain: lark ? sdk.Domain.Lark : sdk.Domain.Feishu,
        loggerLevel,
        handshakeTimeoutMs: 15000,
        onReady: () => r.state(true),
        onReconnecting: () => r.state(false),
        onReconnected: () => r.state(true),
        onError: () => r.state(false, "飞书长连接失败，请检查凭证和事件订阅"),
      });
      const dispatcher = new sdk.EventDispatcher({ loggerLevel }).register({
        "card.action.trigger": async (raw: unknown) => {
          const button = buttonEvent.safeParse(raw).data;
          const ok =
            button &&
            !r.signal.aborted &&
            (await r.stop?.(
              button.action.value.stop,
              button.operator.open_id,
              button.context.open_chat_id,
              button.context.open_message_id,
            ));
          return {
            toast: {
              type: ok ? "success" : "info",
              content: ok ? "正在停止" : "任务已结束或无权停止",
            },
          };
        },
        "im.message.receive_v1": async (data) => {
          const event = parseFeishu(data, appId, me.bot.open_id);
          if (event && !r.signal.aborted) await r.receive(event);
        },
      });
      r.signal.addEventListener("abort", () => client.close({ force: true }), { once: true });
      await client.start({ eventDispatcher: dispatcher });
    },
    async groupName(peer) {
      return label(
        z.object({ name: z.string() }).parse(await call("im/v1/chats/" + encodeURIComponent(peer)))
          .name,
      );
    },
    async send(out) {
      let content: object = { text: out.text };
      if (out.file) {
        const form = new FormData();
        form.set("file_type", "stream");
        form.set("file_name", out.file.name);
        form.set("file", out.file.body, out.file.name);
        content = z.object({ file_key: z.string() }).parse(await call("im/v1/files", form));
      }
      const message = {
        msg_type: out.file ? "file" : out.progress ? "interactive" : "text",
        content: JSON.stringify(out.progress ? card(out.text, out.key) : content),
      };
      if (out.edit) {
        await call(
          "im/v1/messages/" + encodeURIComponent(out.edit),
          { content: JSON.stringify(card(out.text)) },
          "PATCH",
        );
        return out.edit;
      }
      if (out.thread && !out.replyTo) throw new Rejected("无法定位原话题");
      const result = out.replyTo
        ? await call("im/v1/messages/" + encodeURIComponent(out.replyTo) + "/reply", {
            ...message,
            uuid: out.key,
            reply_in_thread: !!out.thread,
          })
        : await call("im/v1/messages?receive_id_type=chat_id", {
            ...message,
            uuid: out.key,
            receive_id: out.peer,
          });
      return z.object({ message_id: z.string() }).parse(result).message_id;
    },
    async download(key, externalId, image) {
      return request(
        base +
          "im/v1/messages/" +
          encodeURIComponent(externalId) +
          "/resources/" +
          encodeURIComponent(key) +
          "?type=" +
          (image ? "image" : "file"),
        { headers: { Authorization: "Bearer " + (await token()) } },
      );
    },
  };
}

/** 飞书扫码创建应用，凭证只在服务端兑换。关闭向导或超时会终止 SDK 轮询。 */
export async function registerFeishu(
  signal: AbortSignal,
  ready: (qr: { url: string; expireIn: number }) => void,
) {
  const sdk = await import("@larksuiteoapi/node-sdk");
  const result = await sdk.registerApp({
    signal,
    source: "minibot",
    createOnly: true,
    onQRCodeReady: ready,
    addons: {
      scopes: {
        tenant: [
          "im:message.p2p_msg:readonly",
          "im:message.group_at_msg:readonly",
          "im:message:send_as_bot",
          "im:resource",
          "im:chat:readonly",
        ],
      },
      events: { items: { tenant: ["im.message.receive_v1"] } },
      callbacks: { items: ["card.action.trigger"] },
    },
  });
  if (result.user_info?.tenant_brand === "lark")
    throw new AppError("invalid", "请使用飞书账号扫码");
  return { platform: "feishu" as const, appId: result.client_id, secret: result.client_secret };
}
