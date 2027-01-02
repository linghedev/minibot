/** Bot 工作环境的升级样例，以及换环境前后的历史事件。 */
import { DEFAULT_BOT_THINKING } from "@minibot/protocol";
import type { DesignState } from "./fixtures.ts";

/** 补上暂不可用、待确认的 Bot，保留原环境事件供消息界面展示。 */
export function withMachineFixtures(s: DesignState): DesignState {
  const backup = s.bots.find((b) => b.id === "bot-backup-23");
  const first = backup && s.messages.find((m) => m.chatId === backup.chatId);
  const moved = first && {
    id: "m-moved",
    chatId: first.chatId,
    author: { kind: "bot" as const, id: backup.id },
    createdAt: first.createdAt - 60_000,
    parts: [{ kind: "machine-changed" as const, memberId: s.meId, machine: "file-server" }],
  };
  return {
    ...s,
    bots: [
      ...s.bots,
      {
        id: "bot-log-7",
        name: "翻译助手",
        workspace: { id: "bot-log-7", status: "unavailable" },
        prompt: "",
        thinking: DEFAULT_BOT_THINKING,
        chatId: "c-bot-log-7",
        memory: "",
        running: false,
      },
      {
        id: "bot-archive",
        name: "归档助手",
        workspace: { id: "bot-archive", status: "confirm" },
        prompt: "备份项目文档并检查归档完整性。",
        thinking: DEFAULT_BOT_THINKING,
        chatId: "c-bot-archive",
        memory: "",
        running: false,
      },
    ],
    chats: [
      ...s.chats,
      { id: "c-bot-log-7", kind: "bot", botId: "bot-log-7", unread: false },
      { id: "c-bot-archive", kind: "bot", botId: "bot-archive", unread: false },
    ],
    routines: [
      ...s.routines,
      {
        id: "r-archive",
        botId: "bot-archive",
        chatId: "c-bot-archive",
        name: "归档项目文档",
        instruction: "检查本周项目文档，整理归档清单。",
        schedule: {
          kind: "cron",
          cron: "0 17 * * 5",
          text: "每周五 17:00",
          timezone: "Asia/Shanghai",
        },
        enabled: true,
        count: 0,
      },
    ],
    messages: moved ? [moved, ...s.messages] : s.messages,
  };
}
