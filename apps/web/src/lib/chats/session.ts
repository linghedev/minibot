/**
 * 登录期间按对话保存的界面状态。只保留草稿、阅读位置和手动展开的选择，消息正文仍由请求缓存管理。
 */
import type { Message } from "@minibot/protocol/api";
import { createDraft, type Draft } from "./draft.ts";

/** 翻看历史时记住最靠近视口顶部的消息和它距顶部的像素数，底部跟随新消息时不需要锚点。 */
export type ReadingPosition = { anchor: string; offset: number };

/** 每条对话各一份，展开记录里的键包含消息 id，因为工具调用 id 只在一条消息内唯一。 */
export type ChatState = {
  id: string;
  draft: Draft;
  readonly position: ReadingPosition | undefined;
  remember: (position: ReadingPosition | undefined) => void;
  expanded: Map<string, boolean>;
};

type StorageAccess = Pick<Storage, "getItem" | "setItem" | "removeItem">;

function browserStorage() {
  try {
    return window.localStorage;
  } catch {
    return undefined;
  }
}

/** 成员切换时重建。只清理从列表中消失的对话，新建的 Bot 可能比对话列表先到。 */
export function createChatSession(
  memberId?: string,
  storage: StorageAccess | undefined = browserStorage(),
) {
  const key = (id: string) => `minibot.draft.${memberId}.${id}`;

  function save(id: string, value: string) {
    if (!memberId || !storage) return;
    try {
      if (value.trim()) storage.setItem(key(id), value);
      else storage.removeItem(key(id));
    } catch {
      // 存储已满时仍可切换对话和发送，避免刷新后恢复过期文字。
      try {
        storage.removeItem(key(id));
      } catch {
        // 浏览器禁止访问站点数据时只保留内存草稿。
      }
    }
  }

  function restore(id: string) {
    if (!memberId || !storage) return createDraft();
    let saved: string;
    try {
      saved = storage.getItem(key(id)) ?? "";
    } catch {
      return createDraft();
    }
    const draft = createDraft([], saved);
    draft.subscribe(() => {
      const { value, action } = draft.snapshot();
      // 快捷操作会暂时替换输入框。刷新时恢复操作之前的正文。
      if (action || value === saved) return;
      saved = value;
      save(id, value);
    });
    return draft;
  }

  const states = new Map<string, ChatState>();
  let known = new Set<string>();
  return {
    get(id: string): ChatState {
      let state = states.get(id);
      if (!state) {
        let position: ReadingPosition | undefined;
        state = {
          id,
          draft: restore(id),
          expanded: new Map(),
          get position() {
            return position;
          },
          remember(next) {
            position = next;
          },
        };
        states.set(id, state);
      }
      return state;
    },
    reviseQuote(message: Message) {
      states.get(message.chatId)?.draft.reviseQuote(message);
    },
    sync(chats: readonly { id: string }[]) {
      const next = new Set(chats.map((chat) => chat.id));
      for (const id of known) {
        if (next.has(id)) continue;
        states.get(id)?.draft.dispose();
        states.delete(id);
        save(id, "");
      }
      known = next;
    },
    dispose() {
      for (const state of states.values()) state.draft.dispose();
      states.clear();
    },
  };
}
