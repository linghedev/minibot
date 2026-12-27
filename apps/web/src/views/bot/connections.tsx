/**
 * Bot 详情里「自己的连接」一节（D5）：列出这个 Bot 自己的连接（名称、类型、状态），点一行进团队设置的「连接」并展开这一条。
 * 只读，不能填凭证、不能增删改。这一节只接收数据：连接列表由 Bot 页（`pages/bot.tsx`）取好、只留这个 Bot 自己的再交进来。
 */
import { StartActions } from "#components/chat/start-actions.tsx";
import type { Bot, Connection } from "@minibot/protocol/api";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { usePaths } from "#lib/paths.ts";
import { connectionAnchor, ConnectionStatusBadge } from "#views/settings/connections.tsx";

/**
 * 「自己的连接」一节要显示的：这个 Bot 自己的连接，还没取到时没有 `list`；没取到时 `error` 是原因。
 * 有 `error` 时只显示原因，手里有旧的列表也不显示。
 */
export type OwnConnections = {
  list?: readonly Connection[] | undefined;
  error?: string | undefined;
  onRetry?: () => void;
};

/** 「自己的连接」一节。没取到时在卡片内重试。 */
export function BotConnectionsSection({
  bot,
  list,
  error,
  onRetry,
}: OwnConnections & { bot: Bot }) {
  const paths = usePaths();
  return (
    <Card>
      <CardHeader>
        <CardTitle>自己的连接</CardTitle>
        <Link to={paths.team("connections")} className="ml-auto text-label-md text-brand">
          查看全部连接
        </Link>
      </CardHeader>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-body-sm text-destructive"
        >
          没有取到连接：{error}
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              重试
            </Button>
          )}
        </div>
      ) : !list ? (
        <p className="text-body-sm text-muted-foreground">正在读取</p>
      ) : list.length === 0 ? (
        <div className="text-body-sm text-muted-foreground">
          它还没有自己的连接。
          <StartActions kind="connections" bot={bot} />
        </div>
      ) : (
        <ul className="-mx-4 divide-y border-t">
          {list.map((connection) => (
            <li key={connection.id}>
              <Link
                to={`${paths.team("connections")}#${connectionAnchor(connection.id)}`}
                className="flex min-w-0 items-center gap-2 px-4 py-2.5 hover:bg-accent"
              >
                <Icon name="plug" className="shrink-0 text-muted-foreground" />
                <span className="min-w-0 truncate font-mono text-mono-md">{connection.name}</span>
                <span className="ml-auto shrink-0">
                  <ConnectionStatusBadge status={connection.status} />
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
