/**
 * 对话状态的作用域。外框随登录成员挂载，消息区只提供当前对话的展开记录，设计稿里单独展示的零件用自己的状态。
 */
import {
  createContext,
  type ReactNode,
  useContext,
  useEffect,
  useState,
  useSyncExternalStore,
} from "react";
import type { Bot } from "@minibot/protocol/api";
import type { Uploader } from "#lib/chats/attachments.ts";
import { createChatSession } from "#lib/chats/session.ts";

const Session = createContext<ReturnType<typeof createChatSession> | null>(null);
type Entry = {
  bots: readonly Bot[] | undefined;
  upload: Uploader;
  onNewBot: () => void;
};
const Entries = createContext<Entry | null>(null);
const Expanded = createContext<Map<string, boolean> | null>(null);

/** 放在登录后的外框里，按成员 id 给 key。退出或切换账号时中止未完成的上传并释放预览。 */
export function ChatSession({
  memberId,
  chats,
  children,
  watchRevisions,
  ...entry
}: {
  memberId: string;
  chats: readonly { id: string }[] | undefined;
  children: ReactNode;
  watchRevisions?: (revise: ReturnType<typeof createChatSession>["reviseQuote"]) => () => void;
} & Entry) {
  const [session] = useState(() => createChatSession(memberId));
  useEffect(() => {
    if (chats) session.sync(chats);
  }, [chats, session]);
  useEffect(() => watchRevisions?.(session.reviseQuote), [watchRevisions, session]);
  useEffect(() => session.dispose, [session]);
  return (
    <Session value={session}>
      <Entries value={entry}>{children}</Entries>
    </Session>
  );
}

function useSession() {
  const session = useContext(Session);
  if (!session) throw new Error("对话需要放在登录后的外框里");
  return session;
}

/** 对话快捷入口共用外框提供的 Bot 列表、上传与草稿。 */
export function useChatEntry() {
  const session = useSession();
  const entry = useContext(Entries);
  if (!entry) throw new Error("快捷入口需要放在登录后的外框里");
  return { ...entry, get: session.get };
}

/** 同一条对话反复打开时取回同一份状态。 */
export function useChatState(chatId: string) {
  return useSession().get(chatId);
}

/** 侧栏单独展示时没有会话。只在有无草稿发生变化时刷新标记。 */
export function useHasDraft(chatId: string) {
  const draft = useContext(Session)?.get(chatId).draft;
  return useSyncExternalStore(draft?.subscribe ?? (() => () => {}), () =>
    Boolean(draft?.snapshot().value.trim()),
  );
}

/** 仅消息区内的工作记录和任务详情用，避免把展开选择传到别的对话。 */
export const ExpandedProvider = Expanded.Provider;

/** 没点过时跟随默认值，点过后记住成员的选择。 */
export function useExpanded(key: string, fallback = false) {
  const choices = useContext(Expanded);
  const [chosen, setChosen] = useState(() => choices?.get(key));
  const open = chosen ?? fallback;
  const toggle = () => {
    choices?.set(key, !open);
    setChosen(!open);
  };
  return { open, toggle };
}
