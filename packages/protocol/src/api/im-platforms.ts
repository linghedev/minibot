/**
 * 平台接入目录。托管地址和私有证书只从服务端专用配置读取，网页表单只接受列出的字段。
 */
const entries = {
  discord: [
    "Discord",
    "团队协作",
    "在 Developer Portal 创建 Bot，启用 Message Content Intent，邀请它加入内部服务器。向导会询问 Bot Token。",
  ],
  slack: [
    "Slack",
    "团队协作",
    "创建 Slack 应用并添加读取和发送消息的权限，开启 Socket Mode、订阅消息事件并安装到工作区。准备 xapp 和 xoxb 两个令牌。",
  ],
  dingtalk: [
    "钉钉",
    "国内应用",
    "创建企业内部应用，启用机器人和 Stream 模式，发布后准备 Client ID 和 Client Secret。",
  ],
  wecom: ["企业微信", "国内应用", "创建智能机器人，选择长连接方式，准备 Bot ID 和 Secret。"],
  wecom_callback: [
    "企业微信回调",
    "国内应用",
    "创建自建应用，准备企业 ID、AgentId、Secret、Token 和 EncodingAESKey，配置可访问的回调地址。",
  ],
  weixin: ["微信", "国内应用", "用手机微信扫描下方二维码，确认关联机器人。使用微信私聊。"],
  qqbot: [
    "QQ",
    "国内应用",
    "在 QQ 开放平台创建机器人，配置沙箱成员和消息权限，准备 App ID 和 Client Secret。",
  ],
  line: [
    "LINE",
    "即时通信",
    "在 LINE Developers 启用 Messaging API，准备 Channel Secret 和 Access Token，并验证 Webhook 地址。",
  ],
  whatsapp_cloud: [
    "WhatsApp Cloud API",
    "即时通信",
    "在 Meta 开发者后台配置业务号码、访问令牌、应用密钥及 Webhook，订阅 messages。",
  ],
  sms: [
    "短信",
    "即时通信",
    "准备 Twilio 国际号码、Account SID 和 Auth Token，保存后把回调地址粘贴到该号码的入站消息设置。",
  ],
  mattermost: [
    "Mattermost",
    "自托管与社区",
    "在工作区创建 Bot，填写站点地址和访问令牌，邀请它加入频道。",
  ],
  homeassistant: [
    "Home Assistant",
    "事件与互通",
    "提供 Home Assistant 服务地址、长期令牌和允许关注的实体编号。事件仅在网页展示。",
  ],
  ntfy: [
    "ntfy",
    "事件与互通",
    "填写服务器地址、私有主题和访问令牌。只有主题身份，通知仅在网页展示。",
  ],
  a2a: [
    "A2A",
    "事件与互通",
    "给每个可信对端分配独立令牌。用一次独立请求提交绑定码，后续请求沿原上下文答复。",
  ],
} as const;
/** 使用统一配置的原生适配器。 */
export type ChannelKey = keyof typeof entries;
/** 只允许显式登记的适配器启动。 */
export const channelKeys = Object.keys(entries) as [ChannelKey, ...ChannelKey[]];
/** 只接收通知的平台没有可信的成员身份。 */
export function eventOnly(platform: string) {
  return ["ntfy", "homeassistant"].includes(platform);
}
const directFields: Partial<Record<ChannelKey, Record<string, string>>> = {
  discord: { DISCORD_BOT_TOKEN: "Bot Token" },
  slack: { SLACK_BOT_TOKEN: "Bot Token · xoxb", SLACK_APP_TOKEN: "App Token · xapp" },
  dingtalk: { DINGTALK_CLIENT_ID: "Client ID", DINGTALK_CLIENT_SECRET: "Client Secret" },
  wecom: { WECOM_BOT_ID: "Bot ID", WECOM_SECRET: "Secret" },
  wecom_callback: {
    WECOM_CALLBACK_CORP_ID: "企业 ID",
    WECOM_CALLBACK_AGENT_ID: "Agent ID",
    WECOM_CALLBACK_CORP_SECRET: "应用 Secret",
    WECOM_CALLBACK_TOKEN: "Token",
    WECOM_CALLBACK_ENCODING_AES_KEY: "EncodingAESKey",
  },
  qqbot: { QQ_APP_ID: "App ID", QQ_CLIENT_SECRET: "Client Secret" },
  line: {
    LINE_CHANNEL_ACCESS_TOKEN: "Channel Access Token",
    LINE_CHANNEL_SECRET: "Channel Secret",
  },
  whatsapp_cloud: {
    WHATSAPP_CLOUD_PHONE_NUMBER_ID: "Phone Number ID",
    WHATSAPP_CLOUD_ACCESS_TOKEN: "Access Token",
    WHATSAPP_CLOUD_APP_SECRET: "App Secret",
    WHATSAPP_CLOUD_VERIFY_TOKEN: "Verify Token",
  },
  sms: {
    ACCOUNT_SID: "Account SID",
    AUTH_TOKEN: "Auth Token",
    NUMBER: "Twilio 号码（含区号）",
    PUBLIC_URL: "完整 HTTPS 回调地址",
  },
  weixin: { BOT_ID: "微信机器人 ID", TOKEN: "机器人令牌", BASE_URL: "微信服务地址" },
};
const profiles: Partial<Record<ChannelKey, Record<string, string | Record<string, string>>>> = {
  mattermost: { URL: "https://chat.example.com", TOKEN: "Bot 访问令牌" },
  homeassistant: {
    URL: "http://127.0.0.1:8123",
    TOKEN: "长期访问令牌",
    ENTITIES: "light.kitchen,sensor.temperature",
  },
  ntfy: { URL: "https://ntfy.sh", TOPIC: "私有主题", TOKEN: "访问令牌" },
  a2a: { PEERS: { "agent-name": "每个对端单独生成至少 32 字符的随机令牌" } },
};
const links: Record<ChannelKey, string> = {
  discord: "discord.com/developers/applications",
  slack: "api.slack.com/apps",
  dingtalk: "open-dev.dingtalk.com/",
  wecom: "work.weixin.qq.com/",
  wecom_callback: "developer.work.weixin.qq.com/document/path/90238",
  weixin: "github.com/Tencent/openclaw-weixin/blob/main/docs/protocol.md",
  qqbot: "q.qq.com/",
  line: "developers.line.biz/en/services/messaging-api/",
  whatsapp_cloud: "developers.facebook.com/docs/whatsapp/",
  sms: "console.twilio.com/",
  mattermost: "developers.mattermost.com/integrate/reference/bot-accounts/",
  homeassistant: "developers.home-assistant.io/docs/api/websocket/",
  ntfy: "docs.ntfy.sh/subscribe/api/",
  a2a: "a2a-protocol.org/latest/specification/",
};
/** 平台接入方式决定是否需要公网回调、网页扫码或服务器配置。 */
export function channelGuide(platform: ChannelKey) {
  const [name, category, help] = entries[platform];
  return {
    name,
    category,
    help,
    fields: directFields[platform],
    template: profiles[platform] ?? directFields[platform]!,
    url: "https://" + links[platform],
    callback: ["line", "whatsapp_cloud", "wecom_callback", "sms", "a2a"].includes(platform),
    scan: ["weixin", "wecom", "dingtalk"].includes(platform),
  };
}
/** 目录顺序和网页一致。 */
export const imPlatforms = ["feishu", "telegram", ...channelKeys] as const;
// 已下线平台的历史气泡继续显示原名称，不把它们当成可用的接入选项。
const historical: Record<string, string> = {
  google_chat: "Google Chat",
  teams: "Microsoft Teams",
  yuanbao: "腾讯元宝",
  whatsapp: "WhatsApp",
  signal: "Signal",
  bluebubbles: "BlueBubbles",
  photon: "Photon · iMessage",
  simplex: "SimpleX",
  email: "电子邮件",
  matrix: "Matrix",
  irc: "IRC",
  buzz: "Buzz",
  raft: "Raft",
};
/** 同一名称用于接入引导、来源与历史记录。 */
export function platformName(key: (typeof imPlatforms)[number]) {
  return key === "feishu"
    ? "飞书 / Lark"
    : key === "telegram"
      ? "Telegram"
      : (entries[key]?.[0] ?? historical[key] ?? key);
}
