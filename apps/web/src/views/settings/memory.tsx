/**
 * 设置里的团队记忆。按 Markdown 显示全文和最后更新信息，更新它的 Bot 被删除后仍显示更新时间。
 * 各个 Bot 的记忆在对应的 Bot 详情里查看。
 */
import { StartActions } from "#components/chat/start-actions.tsx";
import type { Bot, TeamMemory } from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Markdown } from "#components/markdown.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { formatBytes, formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";

// 团队记忆右上角的那一行：「3.2 KB · db-01 改于 10:06」；改它的 Bot 不在了时「3.2 KB · 改于 10:06」；
// 从没改过时只有大小，还是空的时什么都不写。
function teamSource(memory: TeamMemory, bots: readonly Bot[], now: number): string {
  const size = formatBytes(memory.size);
  if (memory.updatedAt === undefined) return memory.size > 0 ? size : "";
  const by = bots.find((b) => b.id === memory.updatedBy)?.name;
  const at = formatTime(memory.updatedAt, now);
  return by ? zh`${size} · ${by} 改于 ${at}` : `${size} · 改于 ${at}`;
}

/** 只读的团队记忆。Bot 列表用于查出最后更新者的名称。 */
export function TeamMemoryView({
  memory,
  bots,
  now,
}: {
  memory: TeamMemory;
  bots: readonly Bot[];
  now: number;
}) {
  return (
    <Card className="gap-3">
      <CardHeader className="flex-wrap">
        <CardTitle className="flex items-center gap-2">
          <Icon name="memory" />
          团队记忆
        </CardTitle>
        <span className="ml-auto text-label-sm text-muted-foreground">
          {teamSource(memory, bots, now)}
        </span>
      </CardHeader>
      {memory.text.trim() ? (
        <Markdown text={memory.text} />
      ) : (
        <div className="text-body-sm text-muted-foreground">
          还没有团队记忆。
          <StartActions kind="team" />
        </div>
      )}
    </Card>
  );
}
