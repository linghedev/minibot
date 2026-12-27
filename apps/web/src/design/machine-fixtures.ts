/**
 * 设计稿里 D1（Bot 和机器）的假数据：一个还没安排机器的 Bot（对话是空的，看空状态和「没有机器」），
 * 以及「备份助手」被小王从主机换到 file-server 时它的对话里那一行事件。只往 `seed()` 的结果上加，不改原有的数据。
 */
import { DEFAULT_BOT_THINKING } from "@minibot/protocol";
import type { DesignState } from "./fixtures.ts";

/** 在 `seed()` 生成的数据上加 D1 的假数据。 */
export function withMachineFixtures(s: DesignState): DesignState {
  const backup = s.bots.find((b) => b.id === "bot-backup-23");
  const first = backup && s.messages.find((m) => m.chatId === backup.chatId);
  const moved = first && {
    id: "m-moved",
    chatId: first.chatId,
    author: { kind: "bot" as const, id: backup.id },
    createdAt: first.createdAt - 60_000,
    parts: [{ kind: "machine-changed" as const, memberId: "wang", machine: "file-server" }],
  };
  return {
    ...s,
    bots: [
      ...s.bots,
      {
        id: "bot-log-7",
        name: "翻译助手",
        prompt: "",
        thinking: DEFAULT_BOT_THINKING,
        chatId: "c-bot-log-7",
        memory: "",
        running: false,
      },
    ],
    chats: [...s.chats, { id: "c-bot-log-7", kind: "bot", botId: "bot-log-7", unread: false }],
    messages: moved ? [moved, ...s.messages] : s.messages,
  };
}
