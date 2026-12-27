/**
 * 通过 Discord Gateway 订阅消息。群授权以真实频道和已有话题为准，收到提及时不创建话题。
 * 只在投递队列明确指定目标后调用发信接口，禁止外部正文触发额外的提及。
 */
import { ChannelType, Client, Events, GatewayIntentBits, Partials } from "discord.js";
import { z } from "zod";
import { Rejected, request } from "./adapter.ts";
import { accept, channel, hash, json, session, type Fields } from "./transport.ts";

const id = z.string().regex(/^\d+$/);
const base = "https://discord.com/api/v10";

/** 用平台返回的 Bot 编号标识账号，轮换令牌时保持身份稳定。 */
export async function discord(f: Fields) {
  const token = f("DISCORD_BOT_TOKEN");
  const headers = { authorization: "Bot " + token };
  const me = z
    .object({ id, bot: z.literal(true) })
    .parse(await json(base + "/users/@me", { headers }));
  return channel("discord", me.id, {
    async listen(r) {
      const life = session(r);
      const client = new Client({
        intents: [
          GatewayIntentBits.Guilds,
          GatewayIntentBits.GuildMessages,
          GatewayIntentBits.DirectMessages,
          GatewayIntentBits.MessageContent,
        ],
        partials: [Partials.Channel],
      });
      client.on(Events.ClientReady, () => r.state(true));
      client.on(Events.ShardResume, () => r.state(true));
      client.on(Events.ShardReconnecting, () => r.state(false));
      client.on(Events.ShardDisconnect, life.fail);
      client.on(Events.Error, life.fail);
      client.on(Events.Invalidated, life.fail);
      client.on(Events.MessageCreate, (m) =>
        life.run(async () => {
          if (m.author.bot || m.author.id === me.id || m.webhookId || m.system) return;
          const c = m.channel;
          if (!m.guildId && c.type !== ChannelType.DM) return;
          const thread = c.isThread() ? c : undefined;
          if (thread && !thread.parentId) return;
          const group = !!m.guildId;
          const name = thread
            ? (thread.parent?.name ?? thread.parentId!)
            : "name" in c
              ? c.name
              : m.author.username;
          await accept(r, {
            peer: thread?.parentId ?? c.id,
            group,
            thread: thread?.id ?? "",
            ...(thread && { topic: thread.name }),
            name: name || c.id,
            sender: m.author.id,
            externalId: m.id,
            mentioned: m.mentions.users.has(me.id),
            text: m.content.replaceAll(new RegExp("<@!?" + me.id + ">", "g"), "").trim(),
            ...(m.reference?.messageId && { quote: m.reference.messageId }),
            media: m.attachments.map((a) => ({
              key: a.url,
              name: a.name,
              image: !!a.contentType?.startsWith("image/"),
            })),
          });
        }),
      );
      try {
        life.run(() => client.login(token));
        await life.wait();
      } finally {
        await client.destroy();
      }
    },
    async send(o) {
      const target = id.parse(o.thread || o.peer);
      const data = new FormData();
      data.set(
        "payload_json",
        JSON.stringify({
          content: o.text,
          allowed_mentions: { parse: [], replied_user: false },
          nonce: hash(o.key).slice(0, 24),
          enforce_nonce: true,
          ...(o.replyTo && {
            message_reference: { message_id: id.parse(o.replyTo), fail_if_not_exists: false },
          }),
        }),
      );
      if (o.file) data.set("files[0]", o.file.body, o.file.name);
      return z.object({ id }).parse(
        await json(base + "/channels/" + target + "/messages", {
          method: "POST",
          headers,
          body: data,
        }),
      ).id;
    },
    async download(key) {
      const url = new URL(key);
      if (url.origin !== "https://cdn.discordapp.com" || !url.pathname.startsWith("/attachments/"))
        throw new Rejected("Discord 附件地址无效");
      return request(url.href);
    },
  });
}
