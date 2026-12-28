/** 历史按请求去重，只摘录对话允许复制的内容，完整结果由原对话展示。 */
import { messageText, type TeamSkillRun } from "@minibot/protocol/api";
import type { history } from "./team-skills.repository.ts";

/** 同一请求重试后只展示最新结果。 */
export function groupHistory(rows: Awaited<ReturnType<typeof history>>) {
  const seen = new Set<string>();
  const groups = new Map<string, TeamSkillRun[]>();
  for (const { entry, parts, status, messageId, error } of rows) {
    const { id, skillId, member, fields, botId, createdAt } = entry;
    if (seen.has(id)) continue;
    seen.add(id);
    const list = groups.get(skillId) ?? [];
    list.push({
      id,
      at: createdAt.getTime(),
      member,
      fields,
      botId,
      status: status ?? (messageId ? "failed" : "lost"),
      result: (error || messageText({ parts: parts ?? [] })).slice(0, 300),
      ...(messageId && { messageId }),
    });
    groups.set(skillId, list);
  }
  return groups;
}
