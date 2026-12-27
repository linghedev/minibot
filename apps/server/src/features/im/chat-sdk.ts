/**
 * Vercel Chat SDK 负责签名、平台消息解析与发送。每个安装有独立的短期状态和附件读取函数。
 * 本地数据库仍然决定成员授权、任务归属、群批准和回执。不给 SDK 注册全局单例。
 */
import { randomUUID } from "node:crypto";
import { Chat, type Adapter as Platform, type MessageHandler } from "chat";
import { createMemoryState } from "@chat-adapter/state-memory";
import { z } from "zod";
import type { ChannelKey } from "@minibot/protocol/api";
import { Rejected } from "./adapter.ts";
import { accept, channel, session, type Fields } from "./transport.ts";

async function create(key: ChannelKey, f: Fields) {
  const logger = {
    child() {
      return this;
    },
    debug() {},
    info() {},
    warn() {},
    error() {},
  };
  switch (key) {
    case "slack":
      return (await import("@chat-adapter/slack")).createSlackAdapter({
        mode: "socket",
        botToken: f("SLACK_BOT_TOKEN"),
        appToken: f("SLACK_APP_TOKEN"),
        logger,
      });
    case "whatsapp_cloud":
      return (await import("@chat-adapter/whatsapp")).createWhatsAppAdapter({
        phoneNumberId: f("WHATSAPP_CLOUD_PHONE_NUMBER_ID"),
        accessToken: f("WHATSAPP_CLOUD_ACCESS_TOKEN"),
        appSecret: f("WHATSAPP_CLOUD_APP_SECRET"),
        verifyToken: f("WHATSAPP_CLOUD_VERIFY_TOKEN"),
        logger,
      });
    default:
      throw new Error("未知平台");
  }
}
const keys = {
  slack: "SLACK_BOT_TOKEN",
  whatsapp_cloud: "WHATSAPP_CLOUD_PHONE_NUMBER_ID",
} as const;
/** 长连接只允许平台事件，回调平台保留 SDK 的原始请求验签。 */
export async function chatSdk(key: ChannelKey, f: Fields) {
  if (!(key in keys)) throw new Error("未知平台");
  const adapter: Platform = await create(key, f);
  const chat = new Chat({
    userName: "minibot",
    adapters: { [adapter.name]: adapter },
    state: createMemoryState(),
    logger: "silent",
    concurrency: "queue",
  });
  const media = new Map<string, () => Promise<Buffer | ArrayBuffer>>();
  return channel(key, f(keys[key as keyof typeof keys]), {
    ...(key === "whatsapp_cloud" && {
      hook: async (req: Request) => {
        // 同一 Meta 应用可以订阅多个号码；签名只证明来源，不能证明消息属于这个号码。
        if (req.method === "POST") {
          const scope = z.object({
            entry: z.array(
              z.object({
                changes: z.array(
                  z.object({
                    value: z.object({
                      metadata: z.object({
                        phone_number_id: z.literal(f("WHATSAPP_CLOUD_PHONE_NUMBER_ID")),
                      }),
                      messages: z.array(z.object({ group_id: z.never().optional() })).optional(),
                    }),
                  }),
                ),
              }),
            ),
          });
          if (!scope.safeParse(await req.clone().json()).success)
            return new Response(null, { status: 403 });
        }
        const pending: Promise<unknown>[] = [];
        const response = await adapter.handleWebhook(req, {
          waitUntil: (task) => pending.push(task),
        });
        await Promise.all(pending);
        return response;
      },
    }),
    async listen(r) {
      const life = session(r);
      const incoming: MessageHandler = async (t, m) => {
        if (m.author.isBot === true || m.author.isMe || r.signal.aborted) return;
        const slack =
          key === "slack"
            ? z.object({ thread_ts: z.string().optional(), channel: z.string() }).safeParse(m.raw)
                .data
            : undefined;
        const files = [];
        for (const file of m.attachments) {
          if (!file.fetchData) continue;
          const id = randomUUID();
          if (media.size >= 512) media.delete(media.keys().next().value!);
          media.set(id, file.fetchData);
          files.push({ key: id, name: file.name || "附件", image: file.type === "image" });
        }
        await accept(r, {
          peer: slack ? "slack:" + slack.channel + ":" : t.id,
          thread: slack?.thread_ts ?? "",
          group: !t.isDM,
          sender: m.author.userId,
          externalId: m.id,
          name: t.isDM ? m.author.fullName : t.channelId,
          text: m.text,
          mentioned: !!m.isMention || m.replyTo?.author.isMe === true,
          ...(m.replyTo && { quote: m.replyTo.id }),
          media: files,
        });
      };
      chat.onDirectMessage((t, m) => incoming(t, m));
      chat.onNewMention(incoming);
      chat.onNewMessage(incoming);
      try {
        await chat.initialize();
        if (life.signal.aborted) return;
        if (key === "slack" && !adapter.botUserId)
          throw new Rejected("Slack 验证失败，请检查工作区和两个令牌");
        r.state(true);
        await life.wait();
      } finally {
        life.fail();
        media.clear();
        await chat.shutdown();
      }
    },
    async send(out) {
      const thread =
        key === "slack" && out.peer.endsWith(":")
          ? out.peer + (out.thread || out.replyTo || "")
          : out.peer;
      const data = {
        raw: out.text,
        ...(out.file && { files: [{ data: out.file.body, filename: out.file.name }] }),
      };
      const message = out.edit
        ? await adapter.editMessage(thread, out.edit, data)
        : await adapter.postMessage(thread, data);
      return message.id;
    },
    async download(id) {
      const fetchFile = media.get(id);
      if (!fetchFile) throw new Rejected("附件已失效");
      media.delete(id);
      return new Response(new Uint8Array(await fetchFile()));
    },
  });
}
