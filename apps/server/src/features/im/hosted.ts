/**
 * 部署者指定的服务地址只从本机配置读取。长轮询在一批收件全部写库后更新游标，
 * 第一次连接只订阅新消息，避免导入平台上已有的聊天历史。
 */
import { z } from "zod";
import type { ChannelKey } from "@minibot/protocol/api";
import { Rejected, request } from "./adapter.ts";
import { accept, channel, json, lines, post, socket, type Fields } from "./transport.ts";

const str = z.string().min(1);
const wsUrl = (url: string) => url.replace(/^http/, "ws");
const send = (s: { send: (msg: string) => unknown }, v: object) => s.send(JSON.stringify(v));
const auth = (token: string) => ({ authorization: "Bearer " + token });
function ntfy(url: string, f: Fields) {
  const topic = f("TOPIC"),
    token = f("TOKEN");
  if (!/^[\w-]{1,64}$/.test(topic)) throw new Rejected("主题只能使用字母、数字、下划线和连字符");
  const message = z.object({
    id: str,
    event: z.literal("message"),
    title: z.string().optional(),
    message: z.string().optional(),
  });
  return channel("ntfy", url + "/" + topic, {
    async listen(r) {
      const res = await fetch(
        url + "/" + topic + "/json" + (r.cursor ? "?since=" + encodeURIComponent(r.cursor) : ""),
        { headers: auth(token), signal: r.signal, redirect: "error" },
      );
      if (res.ok) r.state(true);
      await lines(res, async (line) => {
        const m = message.safeParse(JSON.parse(line)).data;
        if (!m) return;
        await accept(r, {
          peer: topic,
          sender: topic,
          externalId: m.id,
          text: [m.title, m.message].filter(Boolean).join("\n"),
        });
        await r.advance(m.id);
      });
    },
  });
}
function home(url: string, f: Fields) {
  const ids = new Set(
    f("ENTITIES")
      .split(",")
      .map((s) => s.trim()),
  );
  const event = z.object({
    event: z.object({
      event_type: z.literal("state_changed"),
      context: z.object({ id: str }),
      data: z.object({ entity_id: str, new_state: z.object({ state: z.string() }) }),
    }),
  });
  return channel("homeassistant", url, {
    listen: (r) =>
      socket(
        r,
        wsUrl(url) + "/api/websocket",
        () => {},
        async (s, raw) => {
          const p = z
            .object({ type: str, success: z.boolean().optional(), id: z.number().optional() })
            .parse(raw);
          if (p.type === "auth_required") send(s, { type: "auth", access_token: f("TOKEN") });
          if (p.type === "auth_invalid") throw new Rejected("Home Assistant 令牌无效");
          if (p.type === "auth_ok")
            send(s, { id: 1, type: "subscribe_events", event_type: "state_changed" });
          if (p.type === "result" && p.id === 1) {
            if (!p.success) throw new Error("订阅失败");
            r.state(true);
          }
          const change = event.safeParse(raw).data?.event;
          if (change && ids.has(change.data.entity_id))
            await accept(r, {
              sender: "homeassistant",
              peer: change.data.entity_id,
              text: change.data.new_state.state,
              externalId: change.context.id,
            });
        },
      ),
  });
}
async function mattermost(url: string, f: Fields) {
  const token = f("TOKEN"),
    headers = auth(token),
    base = url + "/api/v4";
  const me = z
    .object({ id: str, username: str })
    .parse(await json(base + "/users/me", { headers }));
  const msg = z.object({
    id: str,
    user_id: str,
    channel_id: str,
    root_id: z.string().optional(),
    message: z.string(),
    type: z.string().optional(),
    file_ids: z.array(str).optional(),
  });
  return channel("mattermost", url + "#" + me.id, {
    listen: (r) =>
      socket(
        r,
        wsUrl(base) + "/websocket",
        (s) => send(s, { seq: 1, action: "authentication_challenge", data: { token } }),
        async (_, raw) => {
          const e = z
            .object({
              status: str.optional(),
              seq_reply: z.number().optional(),
              event: str.optional(),
              data: z
                .object({
                  post: str.optional(),
                  channel_type: str.optional(),
                  channel_display_name: z.string().optional(),
                  mentions: z.string().optional(),
                })
                .optional(),
            })
            .parse(raw);
          if (e.seq_reply === 1) {
            if (e.status !== "OK") throw new Error("认证失败");
            r.state(true);
          }
          if (e.event !== "posted" || !e.data?.post) return;
          const p = msg.parse(JSON.parse(e.data.post));
          if (p.user_id === me.id || p.type) return;
          const mentions = z.array(str).safeParse(JSON.parse(e.data.mentions || "[]")).data;
          await accept(r, {
            sender: p.user_id,
            peer: p.channel_id,
            name: e.data.channel_display_name || p.channel_id,
            group: e.data.channel_type !== "D",
            mentioned: !!mentions?.includes(me.id),
            externalId: p.id,
            thread: p.root_id || "",
            text: p.message,
            media: (p.file_ids ?? []).map((key) => ({ key, name: "附件", image: false })),
          });
        },
      ),
    async download(k) {
      return request(base + "/files/" + encodeURIComponent(k), { headers });
    },
    async send(o) {
      const file_ids: string[] = [];
      if (o.file) {
        const data = new FormData();
        data.set("channel_id", o.peer);
        data.set("files", o.file.body, o.file.name);
        const files = z
          .object({ file_infos: z.array(z.object({ id: str })).min(1) })
          .parse(await json(base + "/files", { method: "POST", headers, body: data }));
        file_ids.push(files.file_infos[0]!.id);
      }
      return z
        .object({ id: str })
        .parse(
          await json(
            base + "/posts",
            post({ channel_id: o.peer, message: o.text, root_id: o.thread, file_ids }, token),
          ),
        ).id;
    },
  });
}
/** 自建服务的请求不跟随重定向，地址只由部署者提供。 */
export async function selfHosted(key: ChannelKey, f: Fields) {
  const address = new URL(f("URL"));
  if (
    !["http:", "https:"].includes(address.protocol) ||
    address.search ||
    address.hash ||
    address.username ||
    address.password
  )
    throw new Rejected("请填写不含凭证和查询参数的服务地址");
  const url = address.href.replace(/\/$/, "");
  switch (key) {
    case "ntfy":
      return ntfy(url, f);
    case "homeassistant":
      return home(url, f);
    case "mattermost":
      return mattermost(url, f);
    default:
      throw new Error("未知平台");
  }
}
