/** 设备授权仅在服务端轮询，不向网页下发设备码、应用密钥或轮询令牌。 */
import { setTimeout as delay } from "node:timers/promises";
import { z } from "zod";
import type { ScanPlatform } from "@minibot/protocol/api";
import { registerFeishu } from "./feishu.ts";
import { loginWeixin } from "./weixin.ts";
import { json, post } from "./transport.ts";

const str = z.string().min(1);
type Show = (qr: { url: string; expireIn: number }) => void;
async function ding(signal: AbortSignal, show: Show) {
  async function call(method: string, data: object) {
    const body = await json("https://oapi.dingtalk.com/app/registration/" + method, {
      ...post(data),
      signal,
    });
    z.object({ errcode: z.coerce.number().int().max(0).min(0) }).parse(body);
    return body;
  }
  const { nonce } = z.object({ nonce: str }).parse(await call("init", { source: "DING_DWS_CLAW" }));
  const qr = z
    .object({
      device_code: str,
      verification_uri_complete: str,
      expires_in: z.number().positive().default(300),
      interval: z.number().default(5),
    })
    .parse(await call("begin", { nonce }));
  show({ url: qr.verification_uri_complete, expireIn: qr.expires_in });
  for (;;) {
    await delay(Math.max(2, qr.interval) * 1000, undefined, { signal });
    const state = z
      .object({ status: str, client_id: str.optional(), client_secret: str.optional() })
      .parse(await call("poll", { device_code: qr.device_code }));
    if (state.status === "SUCCESS")
      return {
        platform: "dingtalk",
        fields: {
          DINGTALK_CLIENT_ID: state.client_id,
          DINGTALK_CLIENT_SECRET: state.client_secret,
        },
      };
    if (state.status !== "WAITING") throw new Error("授权已过期");
  }
}
async function wecom(signal: AbortSignal, show: Show) {
  const host = "https://work.weixin.qq.com/ai/qc/";
  const plat = process.platform === "win32" ? 2 : process.platform === "darwin" ? 1 : 3;
  const qr = z
    .object({ data: z.object({ scode: str, auth_url: str }) })
    .parse(await json(host + "generate?source=minibot&plat=" + plat, { signal })).data;
  show({ url: qr.auth_url, expireIn: 300 });
  for (;;) {
    await delay(3000, undefined, { signal });
    const data = z
      .object({
        data: z.object({ status: str, bot_info: z.object({ botid: str, secret: str }).optional() }),
      })
      .parse(
        await json(host + "query_result?scode=" + encodeURIComponent(qr.scode), { signal }),
      ).data;
    if (data.status === "success" && data.bot_info)
      return {
        platform: "wecom",
        fields: { WECOM_BOT_ID: data.bot_info.botid, WECOM_SECRET: data.bot_info.secret },
      };
    if (["expired", "timeout", "fail", "failed", "error"].includes(data.status))
      throw new Error("授权未完成");
  }
}
const domains = {
  feishu: ["feishu.cn"],
  dingtalk: ["dingtalk.com"],
  wecom: ["work.weixin.qq.com"],
  weixin: ["weixin.qq.com", "weixin110.qq.com"],
};
/** 授权页只允许各家自己的 HTTPS 域名，阻止用户被重定向到无关站点。 */
export function registerDevice(
  key: ScanPlatform,
  signal: AbortSignal,
  ready: Show,
  verify: () => Promise<string>,
) {
  const show: Show = (qr) => {
    const url = new URL(qr.url);
    if (
      url.protocol !== "https:" ||
      url.username ||
      url.password ||
      url.port ||
      !domains[key].some((d) => url.hostname === d || url.hostname.endsWith("." + d))
    )
      throw new Error("授权地址无效");
    ready({ ...qr, url: url.href });
  };
  switch (key) {
    case "feishu":
      return registerFeishu(signal, show);
    case "dingtalk":
      return ding(signal, show);
    case "wecom":
      return wecom(signal, show);
    case "weixin":
      return loginWeixin(signal, show, verify);
  }
}
