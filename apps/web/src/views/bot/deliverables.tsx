/**
 * Bot 页的「成果」标签（D2，PRD F-4）：这个 Bot 交付过的全部文件，按「今天 / 本周 / 更早」分组，可以下载、预览、删除，能跳回它所在的那条消息。
 * 数据在 `pages/bot.tsx` 里取好再传进来。
 */
import type { Bot, Deliverable } from "@minibot/protocol/api";
import { DeliverableList, type DeliverableWhere } from "#components/files/deliverable-list.tsx";
import { EmptyState } from "#components/layout/layout.tsx";

/**
 * 「成果」标签的内容。
 * @param props.items 这个 Bot 的成果，最新的在前
 * @param props.timezone 团队默认时区，分组按它算
 * @param props.where 每一份在哪个对话、跳到哪里
 * @param props.onDelete 删除一份。返回 Promise 时等它结束再关确认弹窗，失败的原因写在弹窗里
 */
export function BotDeliverablesView({
  bot,
  items,
  now,
  timezone,
  where,
  onDelete,
}: {
  bot: Bot;
  items: readonly Deliverable[];
  now: number;
  timezone: string;
  where: (item: Deliverable) => DeliverableWhere;
  onDelete: (item: Deliverable) => Promise<unknown> | void;
}) {
  return (
    <div className="min-h-0 flex-1 overflow-y-auto">
      <div className="mx-auto flex max-w-content flex-col gap-3 px-4 py-6 md:px-6">
        {items.length === 0 ? (
          <EmptyState botId={bot.id} title="还没有成果">
            在对话里告诉它需要什么文件，例如「把这次会议的决定和分工整理成一份纪要发我」。
          </EmptyState>
        ) : (
          <DeliverableList
            items={items}
            now={now}
            timezone={timezone}
            where={where}
            onDelete={onDelete}
          />
        )}
      </div>
    </div>
  );
}
