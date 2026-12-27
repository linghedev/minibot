/** 连接状态和账号验证分开判断。只有真正收到消息才进入最后一步。 */
import {
  eventOnly,
  channelGuide,
  imPlatforms,
  platformName,
  type ImPlatform,
  type ImApp,
} from "@minibot/protocol/api";

const featured: ImPlatform[] = [
  "feishu",
  "weixin",
  "dingtalk",
  "wecom",
  "telegram",
  "slack",
  "discord",
  "qqbot",
];

/** 第一项必须与目录里看到的顺序一致，通知源与聊天账号使用同一份平台清单。 */
export const platformOrder = [...featured, ...imPlatforms.filter((key) => !featured.includes(key))];

const aliases: Partial<Record<ImPlatform, string>> = {
  weixin: "wechat",
  wecom: "企微 智能机器人 wechat work",
  wecom_callback: "企微 自建应用 wechat work",
  sms: "twilio",
  telegram: "电报 botfather",
  feishu: "飞书 lark",
};

/** 按接入方式分区。已接入的保留在原位，避免完成连接后选项在鼠标下跳动。 */
export function platformGroups(search: string) {
  const query = search.trim().toLowerCase();
  const groups = new Map<string, ImPlatform[]>();
  for (const key of platformOrder) {
    const guide = key === "feishu" || key === "telegram" ? undefined : channelGuide(key);
    const title =
      key === "feishu" || guide?.scan
        ? "扫码接入"
        : key === "telegram" || (guide?.fields && !guide.callback)
          ? "填写凭证"
          : guide?.fields
            ? "配置回调"
            : "服务器配置";
    if (
      ![title, key, platformName(key), aliases[key]].some((value) =>
        value?.toLowerCase().includes(query),
      )
    )
      continue;
    groups.set(title, [...(groups.get(title) ?? []), key]);
  }
  return groups;
}

/** 步骤随平台和实际连接状态变化，不能手动跳过验证。 */
export function setupStage(app: ImApp | undefined) {
  if (!app || app.state === "off") return "configure";
  if (app.state !== "ready") return "connect";
  if (eventOnly(app.platform)) return app.lastReceived ? "complete" : "events";
  if (!app.bound) return "bind";
  return app.lastReceived ? "complete" : "test";
}

/** 回调地址只含站内编号，不含平台验证令牌。历史平台不再显示接入方式。 */
export function callbackAddress(base: string, botId: string, key: ImPlatform) {
  if (
    !/^[\w-]+$/.test(botId) ||
    !imPlatforms.includes(key) ||
    key === "feishu" ||
    key === "telegram" ||
    !channelGuide(key).callback
  )
    return "";
  return base.replace(/\/$/, "") + "/im-hook/" + botId + "/" + key;
}
/** 只提供私聊或通知的平台不展示群管理。 */
export function supportsGroups(key: ImPlatform) {
  return (
    imPlatforms.includes(key) &&
    !eventOnly(key) &&
    !["a2a", "sms", "weixin", "whatsapp_cloud", "wecom_callback"].includes(key)
  );
}
