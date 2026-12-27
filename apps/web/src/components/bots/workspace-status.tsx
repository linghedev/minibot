/** Bot 详情和高级设置都显示 Server 确认的工作环境状态。 */
import type { Bot, Machine } from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { workspaceStatus, WORKSPACE_LABELS } from "#lib/bots/workspace.ts";

/** 详情名称来自承载环境的登记信息，工作区 id 不用于查询名称。 */
export function WorkspaceStatus({ bot, machine }: { bot: Bot; machine?: Machine | undefined }) {
  const status = workspaceStatus(bot);
  return (
    <div className="flex flex-wrap items-center justify-center gap-2 text-label-md text-muted-foreground">
      <Icon name="machine" />
      <span className="min-w-0 wrap-anywhere">
        {machine?.name ? `工作环境 · ${machine.name}` : "工作环境"}
      </span>
      <Badge
        variant={status === "ready" ? "success" : status === "offline" ? "default" : "attention"}
      >
        {WORKSPACE_LABELS[status]}
      </Badge>
    </div>
  );
}
