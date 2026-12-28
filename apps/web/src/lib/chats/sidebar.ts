/**
 * 侧栏按当前成员和页面区分浏览器偏好。只存对话 id、分组和显示选项，摘要与搜索记录不落盘。
 * 窄屏抽屉和宽屏侧栏共用外框的这一份状态。
 */
import { firstParagraph } from "#lib/notify/notify.ts";
import { useEffect, useState } from "react";
import type { Bot, Chat, MessageSearchPage } from "@minibot/protocol/api";

/** 置顶、归档和隐藏只影响展示，取消后可以回到原分组。手动未读独立于 server 的已读进度。 */
export type Preference = {
  muted?: boolean;
  pinned?: boolean;
  hidden?: boolean;
  archived?: boolean;
  unread?: boolean;
  group?: string | undefined;
};

/** 读本机保存的分组时忽略损坏的条目，不能把任意缓存内容交给 React 渲染。 */
export function readPreferences(raw: string | null): Map<string, Preference> {
  const prefs = new Map<string, Preference>();
  if (!raw) return prefs;
  try {
    const value: unknown = JSON.parse(raw);
    if (!Array.isArray(value)) return prefs;
    for (const entry of value) {
      if (!Array.isArray(entry)) continue;
      const [id, item] = entry;
      if (typeof id !== "string" || !item || typeof item !== "object") continue;
      prefs.set(id, {
        muted: item.muted === true,
        pinned: item.pinned === true,
        archived: item.archived === true,
        hidden: item.hidden === true,
        unread: item.unread === true,
        group:
          typeof item.group === "string" ? item.group.trim().slice(0, 32) || undefined : undefined,
      });
    }
  } catch {
    // 内容不再是有效的 JSON 时退回默认分组。
  }
  return prefs;
}

/** 搜索框即时筛名称，停止输入后再查历史。切换成员时外框按成员 id 重建。 */
export function useSidebar(memberId: string, design = false) {
  const key = "minibot.sidebar." + (design ? "design." : "") + memberId;
  const [prefs, setPrefs] = useState(() => {
    try {
      return readPreferences(localStorage.getItem(key));
    } catch {
      return new Map<string, Preference>();
    } // 禁用站点存储时仍能在当前页面整理。
  });
  const [temporary, setTemporary] = useState(false);
  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key === key || event.key === null) {
        setPrefs(readPreferences(event.newValue));
        setTemporary(false);
      }
    }
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
  }, [key]);
  const [archiveFilter, setArchiveFilter] = useState<string>();
  const [search, setSearch] = useState<{ text: string; scope?: string | undefined }>();
  const [q, setQuery] = useState("");
  const text = search?.text ?? "";
  const trimmed = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(trimmed), 260);
    return () => clearTimeout(timer);
  }, [trimmed]);
  function change(id: string, patch: Preference) {
    const next = new Map(prefs);
    const item = { ...prefs.get(id), ...patch };
    if (item.muted || item.archived || item.hidden || item.group || item.pinned || item.unread)
      next.set(id, item);
    else next.delete(id);
    setPrefs(next);
    try {
      localStorage.setItem(key, JSON.stringify([...next]));
      setTemporary(false);
    } catch {
      // 存储空间不足或浏览器禁止保存，当前页面内的新偏好继续生效。
      setTemporary(true);
    }
  }
  const clear = () => {
    setSearch(undefined);
    setQuery("");
  };
  return {
    prefs,
    change,
    archiveFilter,
    setArchiveFilter,
    temporary,
    searching: search !== undefined,
    openSearch: (scope?: string) => setSearch({ text, scope }),
    text,
    setText: (value: string) => setSearch({ ...search, text: value }),
    q: trimmed === q ? q : "",
    scope: search?.scope,
    clear,
  };
}

/** 页面提供搜索结果，翻页时已展示的结果不消失。 */
export type SidebarSearch = {
  items: MessageSearchPage["items"];
  more?: boolean;
  loading?: boolean;
  error?: string | undefined;
  load?: () => void;
};

/** 状态在前。提示已经包含当前状态时只显示一次，保留能区分对话的正文。 */
export function sidebarSummary(status: string, preview?: string) {
  const line = firstParagraph([{ kind: "text", text: preview ?? "" }])
    .replaceAll("**", "")
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, "$1");
  if (line && line.startsWith(status)) return line;
  return [status, line].filter(Boolean).join(" · ") || "还没有消息";
}

/** 同一条对话在普通、置顶、分组和搜索列表共用的显示内容。 */
export type SidebarItem = {
  id: string;
  name: string;
  bot?: Bot;
  lastAt?: number | undefined;
  preview?: string | undefined;
  waiting?: boolean | undefined;
  unread: boolean;
  unreadCount: number;
  mentioned: boolean;
  pref: Preference;
};

/** 先按最近说话时间排列，再按分组展示。已删的对话不会因为偏好中还有它而出现。 */
export function sidebarItems(
  bots: readonly Bot[],
  chats: readonly Chat[],
  prefs: ReadonlyMap<string, Preference>,
): SidebarItem[] {
  const byChat = new Map(chats.map((chat) => [chat.id, chat]));
  const fields = (id: string) => {
    const chat = byChat.get(id);
    const pref = prefs.get(id) ?? {};
    return {
      id,
      pref,
      unreadCount: chat?.unreadCount ?? 0,
      mentioned: Boolean(chat?.unread && chat.mentioned),
      unread: Boolean(chat?.unread || pref.unread),
      lastAt: chat?.lastMessageAt,
      preview: chat?.preview,
      waiting: chat?.waiting,
    };
  };
  return [
    ...bots.map((bot) => ({
      ...fields(bot.chatId),
      name: bot.name,
      bot,
    })),
    ...chats.flatMap((c) => (c.kind === "group" ? [{ ...fields(c.id), name: c.name }] : [])),
  ].toSorted((a, b) => (b.lastAt ?? 0) - (a.lastAt ?? 0));
}

/** 归档的对话只进归档列表。隐藏优先于置顶，置顶优先于分组。不同来源的名称分开，用户可以建一个也叫「群聊」的组。 */
export function sidebarSections(items: readonly SidebarItem[]) {
  const pinned: SidebarItem[] = [],
    archived: SidebarItem[] = [],
    hidden: SidebarItem[] = [],
    bots: SidebarItem[] = [],
    groups: SidebarItem[] = [];
  const custom = new Map<string, SidebarItem[]>();
  for (const item of items) {
    const { pref } = item;
    if (pref.archived) archived.push(item);
    else if (pref.hidden) hidden.push(item);
    else if (pref.pinned) pinned.push(item);
    else if (pref.group) {
      const list = custom.get(pref.group) ?? [];
      list.push(item);
      custom.set(pref.group, list);
    } else (item.bot ? bots : groups).push(item);
  }
  return { pinned, archived, hidden, bots, groups, custom };
}

/** 名称和分组都能用来找回对话，匹配时保留最近活动顺序。 */
export function filterConversations(items: readonly SidebarItem[], text: string) {
  const needle = text.trim().toLowerCase();
  return items.filter((item) =>
    [item.name, item.pref.group].some((value) => value?.toLowerCase().includes(needle)),
  );
}
