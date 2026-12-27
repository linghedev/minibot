/**
 * `team_memory` 工具在 server 这边的处理函数（D6）：`read` 读全文，`append`、`replace` 改，结果写成给模型看的文字。
 * 改动成功后把改完的全文交给模型：这次任务的系统提示词里那份是任务开始时的，改过之后就旧了，
 * 模型看着旧的那份可能再追加一遍同样的内容。
 */
import type { TeamMemoryArgs } from "@minibot/protocol";
import type { CallSource } from "#core/hub/hub.ts";
import type { TeamMemoryService } from "./team-memory.service.ts";

// 改完之后交给模型的内容：说明以这份为准，后面是全文。
function changedReply(text: string): string {
  const size = Buffer.byteLength(text);
  if (!text.trim())
    return "已更新团队记忆，现在是空的。系统提示词里的那份是这次任务开始时的，以这里为准。";
  return `已更新团队记忆（${size} 字节）。系统提示词里的那份是这次任务开始时的，已经旧了；改动之后的全文如下，以它为准：\n\n${text}`;
}

/**
 * 建 `team_memory` 的处理函数，在 `tools.ts` 里登记。改动记在发起调用的 Bot（`source.botId`）名下。
 * @returns 处理函数：返回给模型看的内容；`replace` 的原文没找到或出现多次时抛 `AppError`，原因交给模型
 */
export function teamMemoryTool(teamMemory: TeamMemoryService) {
  return async (source: CallSource, args: TeamMemoryArgs): Promise<string> => {
    if (args.action === "read") {
      const text = await teamMemory.text();
      return text.trim() ? text : "团队记忆是空的。";
    }
    const result = await teamMemory.change(source.botId, args);
    return result.changed
      ? changedReply(result.text)
      : `内容已存在，团队记忆没有变化。\n\n${result.text}`;
  };
}
