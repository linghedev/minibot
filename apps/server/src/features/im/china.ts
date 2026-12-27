/**
 * 国内平台的长连接由厂商 SDK 维护。主动发送时只用平台签发的用户或会话编号，
 * 不使用消息里的可变昵称、回调地址或临时登录链接。
 */
import { z } from "zod";
import type { ChannelKey } from "@minibot/protocol/api";
import { Rejected, request } from "./adapter.ts";
import { accept, channel, session, json, post, textOnly, type Fields } from "./transport.ts";

const ding = z.object({
  msgId: z.string(),
  senderStaffId: z.string().optional(),
  senderNick: z.string().optional(),
  conversationId: z.string(),
  conversationType: z.enum(["1", "2"]),
  conversationTitle: z.string().optional(),
  isInAtList: z.boolean().optional(),
  text: z.object({ content: z.string() }),
});
async function dingtalk(f: Fields) {
  const { DWClient, TOPIC_ROBOT } = await import("dingtalk-stream");
  const clientId = f("DINGTALK_CLIENT_ID"),
    clientSecret = f("DINGTALK_CLIENT_SECRET");
  const client = new DWClient({ clientId, clientSecret, keepAlive: true, debug: false });
  client.config.autoReconnect = false;
  return channel("dingtalk", clientId, {
    async listen(r) {
      const life = session(r);
      client.registerCallbackListener(TOPIC_ROBOT, (m) =>
        life.run(async () => {
          const msg = ding.safeParse(JSON.parse(m.data)).data;
          if (msg?.senderStaffId) {
            const group = msg.conversationType === "2";
            await accept(r, {
              peer: group ? "g:" + msg.conversationId : "u:" + msg.senderStaffId,
              sender: msg.senderStaffId,
              externalId: msg.msgId,
              text: msg.text.content,
              group,
              mentioned: msg.isInAtList === true,
              name: (group ? msg.conversationTitle : msg.senderNick) || msg.conversationId,
            });
          }
          client.socketCallBackResponse(m.headers.messageId, { success: true });
        }),
      );
      let connected = false;
      const start = Date.now();
      const monitor = setInterval(() => {
        if (client.connected) {
          if (!connected) r.state(true);
          connected = true;
        } else if (connected || Date.now() - start > 25000) life.fail();
      }, 1000);
      try {
        await client.connect();
        await life.wait();
      } finally {
        clearInterval(monitor);
        client.disconnect();
      }
    },
    async send(o) {
      textOnly(o.file);
      const url = "https://api.dingtalk.com/v1.0";
      const { accessToken } = z
        .object({ accessToken: z.string() })
        .parse(
          await json(
            url + "/oauth2/accessToken",
            post({ appKey: clientId, appSecret: clientSecret }),
          ),
        );
      const group = o.peer.startsWith("g:");
      const id = o.peer.slice(2);
      const body = post({
        robotCode: clientId,
        msgKey: "sampleText",
        msgParam: JSON.stringify({ content: o.text }),
        ...(group ? { openConversationId: id } : { userIds: [id] }),
      });
      const result = z
        .object({
          processQueryKey: z.string(),
          invalidStaffIdList: z.array(z.string()).optional(),
          flowControlledStaffIdList: z.array(z.string()).optional(),
        })
        .parse(
          await json(url + (group ? "/robot/groupMessages/send" : "/robot/oToMessages/batchSend"), {
            ...body,
            headers: { ...body.headers, "x-acs-dingtalk-access-token": accessToken },
          }),
        );
      if (result.invalidStaffIdList?.length || result.flowControlledStaffIdList?.length)
        throw new Rejected("钉钉未接受该收件人");
      return result.processQueryKey;
    },
  });
}
async function qq(f: Fields) {
  const { QQBot } = await import("@tencent-connect/qqbot-nodejs");
  const appId = f("QQ_APP_ID");
  const bot = new QQBot({ appId, appSecret: f("QQ_CLIENT_SECRET"), markdownSupport: false });
  return channel("qqbot", appId, {
    async listen(r) {
      bot.on("ready", () => r.state(true));
      bot.on("resumed", () => r.state(true));
      bot.on("disconnected", () => r.state(false, "QQ 长连接已断开，正在重试"));
      bot.on("message", async (_, m) => {
        const group = m.replyTarget.scope === "group";
        await accept(r, {
          peer: (group ? "g:" : "u:") + m.replyTarget.targetId,
          sender: m.senderId,
          externalId: m.messageId,
          text: m.content,
          group,
          mentioned: m.rawEventType === "GROUP_AT_MESSAGE_CREATE",
          name: group ? "群 " + m.replyTarget.targetId.slice(-8) : m.senderName || m.senderId,
          media: (m.attachments ?? [])
            .filter((a) => a.url)
            .map((a) => ({
              key: a.url,
              name: a.filename || "附件",
              image: a.content_type.startsWith("image/"),
            })),
        });
      });
      try {
        await bot.start(r.signal);
        if (!r.signal.aborted) throw new Error("QQ 已断开");
      } finally {
        bot.stop();
      }
    },
    async send(o) {
      const target = {
        scope: o.peer.startsWith("g:") ? ("group" as const) : ("c2c" as const),
        targetId: o.peer.slice(2),
        ...(o.replyTo && { msgId: o.replyTo }),
      };
      const res = o.file
        ? await bot.sendFile(
            target,
            { buffer: Buffer.from(await o.file.body.arrayBuffer()) },
            { fileName: o.file.name },
          )
        : await bot.sendText(target, o.text);
      return z.object({ id: z.string() }).safeParse(res).data?.id ?? o.key;
    },
    async download(k) {
      const url = new URL(k);
      if (
        url.protocol !== "https:" ||
        !/(?:^|\.)(?:qq\.com|qpic\.cn|qlogo\.cn)$/.test(url.hostname)
      )
        throw new Rejected("附件地址无效");
      return request(k);
    },
  });
}
const wx = z.object({
  msgid: z.string(),
  aibotid: z.string(),
  chattype: z.enum(["group", "single"]),
  chatid: z.string().optional(),
  from: z.object({ userid: z.string() }),
  text: z.object({ content: z.string() }).optional(),
  image: z.object({ url: z.string(), aeskey: z.string().optional() }).optional(),
  file: z.object({ url: z.string(), aeskey: z.string().optional() }).optional(),
});
async function wecom(f: Fields) {
  const { WSClient } = await import("@wecom/aibot-node-sdk");
  const botId = f("WECOM_BOT_ID");
  const ws = new WSClient({
    botId,
    secret: f("WECOM_SECRET"),
    logger: { debug() {}, info() {}, warn() {}, error() {} },
  });
  return channel("wecom", botId, {
    async listen(r) {
      const life = session(r);
      ws.on("authenticated", () => r.state(true));
      ws.on("disconnected", life.fail);
      ws.on("error", life.fail);
      ws.on("message", (m) =>
        life.run(async () => {
          const b = wx.safeParse(m.body).data;
          if (!b || b.aibotid !== botId) return;
          const group = b.chattype === "group";
          const peer = group ? b.chatid : b.from.userid;
          if (!peer) return;
          const item = b.image ?? b.file;
          await accept(r, {
            sender: b.from.userid,
            peer,
            group,
            mentioned: true,
            externalId: b.msgid,
            text: b.text?.content ?? "",
            ...(item && {
              media: [
                {
                  key: JSON.stringify(item),
                  name: b.image ? "图片.jpg" : "附件",
                  image: !!b.image,
                },
              ],
            }),
          });
        }),
      );
      try {
        ws.connect();
        await life.wait();
      } finally {
        ws.disconnect();
      }
    },
    async send(o) {
      const frame = o.file
        ? await ws.sendMediaMessage(
            o.peer,
            "file",
            (
              await ws.uploadMedia(Buffer.from(await o.file.body.arrayBuffer()), {
                type: "file",
                filename: o.file.name,
              })
            ).media_id,
          )
        : await ws.sendMessage(o.peer, { msgtype: "markdown", markdown: { content: o.text } });
      if (frame.errcode) throw new Rejected("企业微信拒绝发送");
      return frame.headers.req_id || o.key;
    },
    async download(k) {
      const item = wx.shape.file.unwrap().parse(JSON.parse(k));
      const u = new URL(item.url);
      if (u.protocol !== "https:" || !u.hostname.endsWith(".qq.com"))
        throw new Rejected("附件地址无效");
      return new Response(new Uint8Array((await ws.downloadFile(item.url, item.aeskey)).buffer));
    },
  });
}
/** 按平台延迟加载 SDK，不在 server 启动时创建额外的连接。 */
export async function china(key: ChannelKey, f: Fields) {
  switch (key) {
    case "dingtalk":
      return dingtalk(f);
    case "qqbot":
      return qq(f);
    case "wecom":
      return wecom(f);
    default:
      throw new Error("未知平台");
  }
}
