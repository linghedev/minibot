/**
 * 把 `bots` 表的一行转成接口里的 `Bot`。Bot 列表、新建和编辑的响应都用它。
 */
import type { Bot, BotAvatarLook } from "@minibot/protocol/api";
import type { BotRow } from "./bots.repository.ts";

/**
 * 把一行 Bot 转成接口里的 `Bot`。空着的列（机器、模型、头像、记忆的改动时间）不写进结果；`Date` 在这里转成毫秒。
 * @param extra 行里没有的对话 ID、实时执行状态与工作环境状态
 */
export function presentBot(
  row: BotRow,
  extra: { chatId: string; running: boolean; workspace: NonNullable<Bot["workspace"]> },
): Bot {
  return {
    id: row.id,
    name: row.name,
    // 两列只由新建时写入，写之前校验过，这里直接当成对应的类型。
    ...(row.avatarShape !== null &&
      row.avatarColor !== null && {
        avatar: {
          shape: row.avatarShape as BotAvatarLook["shape"],
          color: row.avatarColor as BotAvatarLook["color"],
        },
      }),
    ...(row.machineId !== null && { machineId: row.machineId }),
    workspace: extra.workspace,
    prompt: row.prompt,
    ...(row.model !== null && { model: row.model }),
    thinking: row.thinking,
    chatId: extra.chatId,
    memory: row.memory,
    ...(row.memoryUpdatedAt && { memoryUpdatedAt: row.memoryUpdatedAt.getTime() }),
    running: extra.running,
  };
}
