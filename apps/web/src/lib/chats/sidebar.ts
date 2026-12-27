/** 窄屏抽屉和宽屏侧栏共用搜索条件，关闭时清空输入和对话范围。 */
import { useEffect, useState } from "react";
import type { Bot, Chat, Machine, MessageSearchPage } from "@minibot/protocol/api";

/** 输入时立即筛选对话名称，停止输入后才查询消息正文。 */
export function useSidebar() {
  const [search, setSearch] = useState<{ text: string; scope?: string | undefined }>();
  const [q, setQuery] = useState("");
  const text = search?.text ?? "";
  const trimmed = text.trim();
  useEffect(() => {
    const timer = setTimeout(() => setQuery(trimmed), 260);
    return () => clearTimeout(timer);
  }, [trimmed]);
  const clear = () => {
    setSearch(undefined);
    setQuery("");
  };
  return {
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

/** 搜索命中的是对话编号，打开 Bot 页面还要用对应的 Bot 编号。 */
export type SidebarItem = {
  id: string;
  name: string;
  bot?: Bot;
  machine?: Machine | undefined;
  lastAt?: number | undefined;
  unread: boolean;
};

/** 合并 Bot 和群聊供搜索和列表共用。同名对话通过编号区分。 */
export function sidebarItems(
  bots: readonly Bot[],
  chats: readonly Chat[],
  machines: readonly Machine[],
): SidebarItem[] {
  const devices = new Map(machines.map((m) => [m.id, m]));
  const byChat = new Map(chats.map((chat) => [chat.id, chat]));
  const fields = (id: string) => {
    const chat = byChat.get(id);
    return {
      id,
      unread: chat?.unread ?? false,
      lastAt: chat?.lastMessageAt,
    };
  };
  return [
    ...bots.map((bot) => ({
      ...fields(bot.chatId),
      name: bot.name,
      bot,
      machine: bot.machineId ? devices.get(bot.machineId) : undefined,
    })),
    ...chats.flatMap((c) => (c.kind === "group" ? [{ ...fields(c.id), name: c.name }] : [])),
  ];
}
