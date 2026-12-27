/**
 * 页面地址的拼法。路由表在 `routes.tsx`，组件里拼链接一律用这里的函数，不手写地址。
 * 同一套页面挂在两处：正式的 `/` 和设计稿的 `/design`（假数据），所以地址前缀由外层的 `PathBase` 决定。
 */
import { createContext, useContext } from "react";

const PathBase = createContext("");

/** 设定它下面的页面用的地址前缀，例如 `/design`。不设时是空串，即正式地址。 */
export const PathBaseProvider = PathBase.Provider;

/** 由设置页直接显示的分组。其余团队资料有各自的取数页面。 */
export const SETTINGS_SECTIONS = ["general", "account", "models", "team", "members"] as const;

/** 「通用」沿用设置首页地址，其他分组可以直接收藏。 */
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** 正式路由和设计稿路由共用的相对地址。 */
export function settingsRoute(section: SettingsSection) {
  return section === "general" ? "settings" : `settings/${section}`;
}

/** 设置里可单独打开的团队信息。 */
export type TeamSection = "memory" | "skills" | "connections";

/** 看板的四个标签（D6）：记忆、技能、连接、成果。 */
export type BoardTab = "memory" | "skills" | "connections" | "deliverables";

/** 地址里要定位到哪条消息的查询参数：对话页打开后滚到这条消息（成果「跳到消息」，D2）。 */
export const MESSAGE_PARAM = "message";

/** 对话里一条消息的锚点元素的 id。 */
export const messageAnchor = (messageId: string) => `message-${messageId}`;

const at = (messageId: string) => `?${MESSAGE_PARAM}=${encodeURIComponent(messageId)}`;

/** 按前缀拼出全站的地址。 */
export function paths(base: string) {
  return {
    home: base || "/",
    setup: `${base}/setup`,
    login: `${base}/login`,
    invite: (token: string) => `${base}/invite/${token}`,
    reset: (token: string) => `${base}/reset/${token}`,
    bot: (botId: string) => `${base}/bots/${botId}`,
    botDetails: (botId: string) => `${base}/bots/${botId}/details`,
    botRoutines: (botId: string) => `${base}/bots/${botId}/routines`,
    botDeliverables: (botId: string) => `${base}/bots/${botId}/deliverables`,
    botSettings: (botId: string) => `${base}/bots/${botId}/settings`,
    chat: (chatId: string) => `${base}/chats/${chatId}`,
    /** Bot 自己的对话，打开后滚到这条消息。 */
    botMessage: (botId: string, messageId: string) => `${base}/bots/${botId}${at(messageId)}`,
    /** 群聊，打开后滚到这条消息。 */
    chatMessage: (chatId: string, messageId: string) => `${base}/chats/${chatId}${at(messageId)}`,
    machines: `${base}/machines`,
    /** 看板的某个标签；「记忆」是 `/board` 本身。 */
    board: (tab: BoardTab = "memory") =>
      tab === "memory" ? `${base}/board` : `${base}/board/${tab}`,
    /** 看板里一条技能的详情（D4）。 */
    skill: (skillId: string) => `${base}/board/skills/${skillId}`,
    doc: (id: string, seq?: number) =>
      `${base}/docs/${encodeURIComponent(id)}${seq ? "?seq=" + seq : ""}`,
    settings: `${base}/${settingsRoute("general")}`,
    setting: (section: SettingsSection) => `${base}/${settingsRoute(section)}`,
    provider: (id: string) =>
      `${base}/${settingsRoute("models")}?provider=${encodeURIComponent(id)}`,
    team: (section: TeamSection) => `${base}/settings/team/${section}`,
  };
}

/** 当前前缀下的地址，组件里用这个。 */
export function usePaths() {
  return paths(useContext(PathBase));
}
