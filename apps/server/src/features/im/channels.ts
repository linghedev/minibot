/**
 * 只加载用户选择的平台。自建服务地址和可信对端配置必须由部署者在专用目录中提供。
 * 连接恢复时重新读配置，账号指纹发生变化时由安装服务拒绝复用旧会话。
 */
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { homedir } from "node:os";
import { z } from "zod";
import { channelGuide, type ChannelKey } from "@minibot/protocol/api";
import { AppError } from "#core/errors.ts";
import type { Adapter } from "./adapter.ts";
import type { Fields } from "./transport.ts";

const chat = async (key: ChannelKey, f: Fields) => (await import("./chat-sdk.ts")).chatSdk(key, f);
const hooks = async (key: ChannelKey, f: Fields) =>
  (await import("./callbacks.ts")).callback(key, f);
const hosted = async (key: ChannelKey, f: Fields) =>
  (await import("./hosted.ts")).selfHosted(key, f);
const native = async (key: ChannelKey, f: Fields) => (await import("./china.ts")).china(key, f);
const adapters = {
  discord: async (_, f) => (await import("./discord.ts")).discord(f),
  slack: chat,
  whatsapp_cloud: chat,
  wecom: native,
  dingtalk: native,
  qqbot: native,
  wecom_callback: hooks,
  line: hooks,
  sms: hooks,
  a2a: hooks,
  mattermost: hosted,
  homeassistant: hosted,
  ntfy: hosted,
  weixin: async (_, f) => (await import("./weixin.ts")).weixin(f),
} satisfies Record<ChannelKey, (key: ChannelKey, f: Fields) => Promise<Adapter>>;

/** 目录组成只能来自站内编号和平台注册表。 */
function configDir(bot: string, key: ChannelKey) {
  if (!/^[\w-]+$/.test(bot)) throw new AppError("invalid", "Bot 编号无效");
  return join(process.env.MINIBOT_HOME ?? join(homedir(), ".minibot"), "im", bot, key);
}
/** 网页凭证整组使用，不与本机凭证混用。 */
export async function connectChannel(
  key: ChannelKey,
  bot: string,
  fields?: Record<string, string>,
) {
  if (!Object.hasOwn(adapters, key)) throw new AppError("invalid", "该平台暂未开放，请断开旧连接");
  const dir = configDir(bot, key);
  const guide = channelGuide(key);
  const expected = fields ? guide.fields : guide.template;
  if (!expected) throw new AppError("invalid", "请先在服务器配置该平台");
  let values = fields;
  if (!values) {
    try {
      const config: unknown = JSON.parse(await readFile(join(dir, "config.json"), "utf8"));
      const value = z.string().trim().min(1).max(32768);
      values =
        key === "a2a"
          ? {
              PEERS: JSON.stringify(
                z.strictObject({ PEERS: z.record(z.string(), value) }).parse(config).PEERS,
              ),
            }
          : z.record(z.string(), value).parse(config);
    } catch {
      throw new AppError("invalid", "没有找到有效的 config.json，请按照模板检查服务器配置");
    }
  }
  const read: Fields = (k) => {
    const v = values[k];
    if (!Object.hasOwn(expected, k) || !v || v.includes("\0"))
      throw new AppError("invalid", "请检查配置项 " + k);
    return v;
  };
  for (const k of Object.keys(expected)) read(k);
  return adapters[key](key, read);
}
