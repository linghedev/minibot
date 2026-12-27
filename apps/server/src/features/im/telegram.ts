/**
 * Telegram Bot API。只读取新消息，群里校验实体偏移和被回复账号，编辑及频道广播不进入任务。
 */
import { setTimeout as wait } from "node:timers/promises";
import { z } from "zod";
import { AppError } from "#core/errors.ts";
import { type Adapter, type Incoming, Rejected, label, request } from "./adapter.ts";

const entity = z.object({
  type: z.string(),
  offset: z.int().nonnegative(),
  length: z.int().positive(),
});
const file = z.object({ file_id: z.string(), file_name: z.string().optional() });
const incoming = z.object({
  message_id: z.int(),
  message_thread_id: z.int().optional(),
  is_topic_message: z.boolean().optional(),
  from: z.object({ id: z.int(), is_bot: z.literal(false), first_name: z.string().optional() }),
  chat: z.object({
    id: z.int(),
    type: z.enum(["private", "group", "supergroup"]),
    title: z.string().optional(),
  }),
  text: z.string().optional(),
  caption: z.string().optional(),
  entities: z.array(entity).optional(),
  caption_entities: z.array(entity).optional(),
  reply_to_message: z
    .object({
      message_id: z.int(),
      from: z.object({ id: z.int() }).optional(),
      forum_topic_created: z.object({ name: z.string() }).optional(),
    })
    .optional(),
  document: file.optional(),
  photo: z.array(file).optional(),
  sender_chat: z.unknown().optional(),
});
const result = z.object({
  ok: z.boolean(),
  result: z.unknown().optional(),
  error_code: z.number().optional(),
  parameters: z.object({ retry_after: z.number().optional() }).optional(),
});
const callback = z.object({
  id: z.string(),
  from: z.object({ id: z.int(), is_bot: z.literal(false) }),
  data: z.string().regex(/^stop:[a-f0-9-]{36}$/),
  message: z.object({ message_id: z.int(), chat: z.object({ id: z.int() }) }),
});
const updates = z.array(
  z.object({
    update_id: z.int(),
    message: z.unknown().optional(),
    callback_query: z.unknown().optional(),
  }),
);
const login = z.object({
  id: z.int(),
  is_bot: z.literal(true),
  username: z.string().regex(/^\w+$/),
});
type Login = z.infer<typeof login>;

/** 群里只处理真实提及、定向命令和直接回复。话题缺少编号时不能退到主群。 */
export function parseTelegram(raw: unknown, me: Login): Incoming | undefined {
  const msg = incoming.safeParse(raw).data;
  if (
    !msg ||
    msg.sender_chat ||
    !msg.message_id ||
    (msg.is_topic_message && !msg.message_thread_id)
  )
    return;
  const group = msg.chat.type !== "private";
  const text = msg.text ?? msg.caption ?? "";
  const handle = "@" + me.username.toLowerCase();
  const directed = (msg.entities ?? msg.caption_entities ?? []).some((e) => {
    const token = text.slice(e.offset, e.offset + e.length).toLowerCase();
    return (
      (e.type === "mention" && token === handle) ||
      (e.type === "bot_command" && e.offset === 0 && token.endsWith(handle))
    );
  });
  if (group && !directed && msg.reply_to_message?.from?.id !== me.id) return;
  const media = msg.document ?? msg.photo?.at(-1);
  if (!text.trim() && !media) return;
  const thread = msg.is_topic_message ? String(msg.message_thread_id) : "";
  return {
    sender: String(msg.from.id),
    peer: String(msg.chat.id),
    group,
    externalId: String(msg.message_id),
    thread,
    name: label(msg.chat.title ?? msg.from.first_name ?? "Telegram"),
    ...(thread && {
      topic: label(msg.reply_to_message?.forum_topic_created?.name ?? "话题 " + thread),
    }),
    text: text.replace(new RegExp("^/(start|stop)" + handle + "(?=\\s|$)", "i"), "/$1").trim(),
    ...(msg.reply_to_message && { quote: String(msg.reply_to_message.message_id) }),
    ...(media && {
      media: [{ image: !msg.document, name: media.file_name ?? "图片.jpg", key: media.file_id }],
    }),
  };
}

/** getMe 和 webhook 检查均通过才开始轮询。遇到其他消费者时绝不删除对方的 webhook。 */
export async function telegram(token: string): Promise<Adapter> {
  const base = "https://api.telegram.org/bot" + token + "/";
  async function call(method: string, body: object = {}, signal?: AbortSignal) {
    const form = body instanceof FormData;
    const response = await request(
      base + method,
      {
        method: "POST",
        ...(signal && { signal }),
        ...(form
          ? { body }
          : { body: JSON.stringify(body), headers: { "Content-Type": "application/json" } }),
      },
      method === "getUpdates" ? 40000 : 30000,
    );
    const data = result.parse(await response.json());
    if (!data.ok) {
      if (data.error_code === 429)
        throw new Rejected("Telegram 限流", 1000 * (data.parameters?.retry_after ?? 10));
      if (data.error_code === 409)
        throw new Rejected("另一个服务正在接收这个 Bot 的消息，请先停止它");
      if (data.error_code === 401) throw new Rejected("令牌已失效，请重新接入");
      if (response.status >= 500) throw new Error("无法确认 Telegram 的结果");
      throw new Rejected("Telegram 拒绝了请求，请检查机器人权限和原话题");
    }
    return data.result;
  }
  const me = login.parse(await call("getMe"));
  if (z.object({ url: z.string() }).parse(await call("getWebhookInfo")).url)
    throw new AppError("conflict", "这个 Bot 已配置 Webhook，请使用独立的 Bot 或先解除原接入");
  return {
    identity: String(me.id),
    name: "@" + me.username,
    url: "https://t.me/" + me.username,
    async listen(receiver) {
      let offset = Number(receiver.cursor ?? 0);
      let delay = 1000;
      while (!receiver.signal.aborted) {
        try {
          const batch = updates.parse(
            await call(
              "getUpdates",
              { offset, timeout: offset ? 25 : 0, allowed_updates: ["message", "callback_query"] },
              receiver.signal,
            ),
          );
          receiver.state(true);
          delay = 1000;
          for (const update of batch) {
            if (receiver.signal.aborted) return;
            const button = callback.safeParse(update.callback_query).data;
            if (button) {
              const ok = await receiver.stop?.(
                button.data.slice(5),
                String(button.from.id),
                String(button.message.chat.id),
                String(button.message.message_id),
              );
              await call("answerCallbackQuery", {
                callback_query_id: button.id,
                text: ok ? "正在停止" : "任务已结束或无权停止",
              }).catch(() => undefined);
              continue;
            }
            const event = parseTelegram(update.message, me);
            if (event) await receiver.receive(event);
          }
          const last = batch.at(-1);
          if (last) {
            await receiver.advance(String(last.update_id + 1));
            offset = last.update_id + 1;
          } else if (!offset) await wait(1200, undefined, { signal: receiver.signal });
        } catch (error) {
          if (receiver.signal.aborted) return;
          receiver.state(
            false,
            error instanceof Rejected ? error.message : "Telegram 暂时无法连接，正在重试",
          );
          await wait(
            error instanceof Rejected && error.retryAfter ? error.retryAfter : delay,
            undefined,
            { signal: receiver.signal },
          ).catch(() => undefined);
          delay = Math.min(60000, delay * 2);
        }
      }
    },
    async send(out) {
      const target = {
        chat_id: out.peer,
        ...(out.thread && { message_thread_id: Number(out.thread) }),
        ...(out.replyTo && { reply_parameters: { message_id: Number(out.replyTo) } }),
      };
      let response: unknown;
      if (out.file) {
        const data = new FormData();
        data.set("chat_id", out.peer);
        if (out.thread) data.set("message_thread_id", out.thread);
        if (target.reply_parameters)
          data.set("reply_parameters", JSON.stringify(target.reply_parameters));
        data.set("document", out.file.body, out.file.name);
        response = await call("sendDocument", data);
      } else
        response = out.edit
          ? await call("editMessageText", {
              chat_id: out.peer,
              message_id: Number(out.edit),
              text: out.text,
              reply_markup: { inline_keyboard: [] },
            })
          : await call("sendMessage", {
              ...target,
              text: out.text,
              ...(out.progress && {
                reply_markup: {
                  inline_keyboard: [[{ text: "停止", callback_data: "stop:" + out.key }]],
                },
              }),
            });
      return String(z.object({ message_id: z.int() }).parse(response).message_id);
    },
    async download(key) {
      const path = z
        .object({
          file_path: z
            .string()
            .regex(/^[\w./-]+$/)
            .refine((p) => !p.includes("..")),
        })
        .parse(await call("getFile", { file_id: key })).file_path;
      return request("https://api.telegram.org/file/bot" + token + "/" + path);
    },
  };
}
