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

/** 成员切换时重建。只清理从列表中消失的对话，新建的 Bot 可能比对话列表先到。 */
export function createChatSession() {
  const states = new Map<string, ChatState>();
  let known = new Set<string>();
  return {
    get(id: string): ChatState {
      let state = states.get(id);
      if (!state) {
        let position: ReadingPosition | undefined;
        state = {
          id,
          draft: createDraft(),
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
      }
      known = next;
    },
    dispose() {
      for (const state of states.values()) state.draft.dispose();
      states.clear();
    },
  };
}
