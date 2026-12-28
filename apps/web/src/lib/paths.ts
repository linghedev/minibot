/**
 * 页面地址的拼法。路由表在 `routes.tsx`，组件里拼链接一律用这里的函数，不手写地址。
 * 同一套页面挂在两处：正式的 `/` 和设计稿的 `/design`（假数据），所以地址前缀由外层的 `PathBase` 决定。
 */
import { createContext, useContext } from "react";

const PathBase = createContext("");

/** 设定它下面的页面用的地址前缀，例如 `/design`。不设时是空串，即正式地址。 */
export const PathBaseProvider = PathBase.Provider;

/** 由设置页直接显示的分组。其余团队资料有各自的取数页面。 */
export const SETTINGS_SECTIONS = [
  "general",
  "account",
  "models",
  "web",
  "team",
  "members",
] as const;

/** 「通用」沿用设置首页地址，其他分组可以直接收藏。 */
export type SettingsSection = (typeof SETTINGS_SECTIONS)[number];

/** 正式路由和设计稿路由共用的相对地址。 */
export function settingsRoute(section: SettingsSection) {
  return section === "general" ? "settings" : `settings/${section}`;
}

/** 设置里可单独打开的团队信息。 */
export type TeamSection = "memory" | "skills" | "connections";

/** 地址里要定位到哪条消息的查询参数：对话页打开后滚到这条消息（成果「跳到消息」，D2）。 */
export const MESSAGE_PARAM = "message";

/** 对话里一条消息的锚点元素的 id。 */
export const messageAnchor = (messageId: string) => `message-${messageId}`;

/** 当前对话中定位原消息，只替换查询参数。 */
export const messageSearch = (messageId: string) =>
  `?${MESSAGE_PARAM}=${encodeURIComponent(messageId)}`;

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
    botLibrary: (botId: string) => `${base}/bots/${botId}/library`,
    botSettings: (botId: string, field?: "model" | "machine" | "name") =>
      `${base}/bots/${botId}/settings${field ? "#bot-" + field : ""}`,
    chat: (chatId: string) => `${base}/chats/${chatId}`,
    /** Bot 自己的对话，打开后滚到这条消息。 */
    botMessage: (botId: string, messageId: string) =>
      `${base}/bots/${botId}${messageSearch(messageId)}`,
    /** 群聊，打开后滚到这条消息。 */
    chatMessage: (chatId: string, messageId: string) =>
      `${base}/chats/${chatId}${messageSearch(messageId)}`,
    announcements: `${base}/announcements`,
    goals: `${base}/goals`,
    board: `${base}/board`,
    blueprints: `${base}/blueprints`,
    triggers: `${base}/triggers`,
    milestones: `${base}/milestones`,
    oncall: `${base}/oncall`,
    retros: `${base}/retros`,
    retro: (id: string) => `${base}/retros/${id}`,
    nudges: `${base}/nudges`,
    agendas: `${base}/agendas`,
    inbox: `${base}/inbox`,
    devices: `${base}/devices`,
    knowledge: `${base}/knowledge`,
    calendar: `${base}/calendar`,
    bookmarks: `${base}/bookmarks`,
    glossary: `${base}/glossary`,
    roles: `${base}/roles`,
    teamSkills: `${base}/team-skills`,
    approvals: `${base}/approvals`,
    decisions: `${base}/decisions`,
    decisionDraft: (id: string) => `${base}/decisions?from=${encodeURIComponent(id)}`,
    artifacts: `${base}/artifacts`,
    projects: `${base}/projects`,
    project: (id: string) => `${base}/projects/${id}`,
    handoffs: `${base}/library/handoffs`,
    handoff: (id: string) => `${base}/library/handoffs/${id}`,
    tables: `${base}/tables`,
    drafts: `${base}/drafts`,
    forms: base + "/forms",
    results: (id: string) => base + "/forms/" + id,
    fill: (id: string) => base + "/fill/" + id,
    blockers: `${base}/blockers`,
    incidents: `${base}/incidents`,
    releaseChecks: `${base}/release-checks`,
    requests: `${base}/requests`,
    sprints: `${base}/sprints`,
    snippets: `${base}/snippets`,
    standups: `${base}/standups`,
    meetings: `${base}/meetings`,
    meeting: (id: string) => `${base}/meetings/${id}`,
    timeLogs: `${base}/time-logs`,
    weekly: `${base}/weekly`,
    report: (id: string) => `${base}/weekly/${encodeURIComponent(id)}`,
    saved: base + "/saved",
    task: ({
      id,
      seq,
      dataset,
      row,
    }: {
      id: string;
      seq?: number | undefined;
      dataset: string;
      row: string;
    }) =>
      base +
      "/docs/" +
      encodeURIComponent(id) +
      "?" +
      new URLSearchParams({ ...(seq && { seq: String(seq) }), dataset, row }),
    chatTaskTodos: `${base}/chat-todos`,
    taskBoard: `${base}/todo-board`,
    todos: `${base}/todos`,
    library: `${base}/library`,
    bugs: `${base}/bugs`,
    releases: `${base}/releases`,
    release: (id: string, version?: number) =>
      `${base}/releases/${id}${version ? "?version=" + version : ""}`,
    doc: (id: string, seq?: number) =>
      `${base}/docs/${encodeURIComponent(id)}${seq ? "?seq=" + seq : ""}`,
    share: (token: string) => `${base}/share/${encodeURIComponent(token)}`,
    settings: `${base}/${settingsRoute("general")}`,
    setting: (section: SettingsSection) => `${base}/${settingsRoute(section)}`,
    provider: (id: string) =>
      `${base}/${settingsRoute("models")}?provider=${encodeURIComponent(id)}`,
    team: (section: TeamSection) => `${base}/settings/team/${section}`,
    skill: (skillId: string) => `${base}/settings/team/skills/${skillId}`,
  };
}

/** 当前前缀下的地址，组件里用这个。 */
export function usePaths() {
  return paths(useContext(PathBase));
}
