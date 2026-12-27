/**
 * 团队设置「连接」（D5）：列出团队共享的和各个 Bot 自己的连接：名称、地址、请求头的名称、状态（已连上 / 正在连接 /
 * 等待凭证 / 已停用 / 出错及原因）、提供的工具（展开看）。等待凭证的那条能跳到对话里那张卡片。
 * 团队设置上不能填凭证、不能增删改，凭证的值从不出现在这里（接口本来也不给）。
 */
import { useEffect, useRef, useState } from "react";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { StartActions } from "#components/chat/start-actions.tsx";
import { EmptyState, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import {
  CONNECTION_STATUS_TEXT,
  CONNECTION_STATUS_VARIANT,
  cardHref,
  groupConnections,
  missingSecrets,
  namesLine,
} from "#lib/connections/connections.ts";
import { usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";
import type { Bot, Chat, Connection } from "@minibot/protocol/api";

/** 一条连接的状态标签。 */
export function ConnectionStatusBadge({ status }: { status: Connection["status"] }) {
  return (
    <Badge variant={CONNECTION_STATUS_VARIANT[status]}>
      <i className="size-1.5 rounded-full bg-current" />
      {CONNECTION_STATUS_TEXT[status]}
    </Badge>
  );
}

/** 团队设置上一条连接的锚点：Bot 详情里点一条连接跳过来时，地址带着它，这一条展开。 */
export function connectionAnchor(id: string): string {
  return `connection-${id}`;
}

function ConnectionRow({
  connection,
  chats,
  open: initiallyOpen,
}: {
  connection: Connection;
  chats: readonly Chat[];
  open: boolean;
}) {
  const paths = usePaths();
  const [open, setOpen] = useState(initiallyOpen);
  const row = useRef<HTMLLIElement>(null);
  // 从 Bot 详情点过来的那一条：滚到它。
  useEffect(() => {
    if (initiallyOpen) row.current?.scrollIntoView({ block: "center" });
  }, [initiallyOpen]);
  const names = namesLine(connection);
  const href = cardHref(connection, chats, paths);
  const dim = !connection.enabled && "opacity-55";
  return (
    <li ref={row} id={connectionAnchor(connection.id)} className="flex flex-col gap-1 px-4 py-3">
      <div className="flex min-w-0 items-center gap-2">
        <Icon name="plug" className={cn("shrink-0 text-muted-foreground", dim)} />
        <span className={cn("min-w-0 truncate font-mono text-mono-md", dim)}>
          {connection.name}
        </span>
        <span className="ml-auto shrink-0">
          <ConnectionStatusBadge status={connection.status} />
        </span>
      </div>
      <div className={cn("flex flex-col gap-1 pl-6", dim)}>
        <p className="truncate font-mono text-mono-sm text-muted-foreground">
          {connection.transport.url}
        </p>
        {names && <p className="text-label-sm text-muted-foreground">{names}</p>}
        {connection.status === "error" && connection.error && (
          <p className="text-label-sm break-words text-destructive">{connection.error}</p>
        )}
        {connection.status === "waiting" && (
          <div className="flex flex-wrap items-center gap-x-2 text-label-sm text-attention">
            <span>等待凭证：{missingSecrets(connection).join("、")}</span>
            {href && (
              <Button asChild variant="ghost" size="sm" className="-my-1">
                <Link to={href}>
                  <Icon name="key" />
                  到对话里填写
                </Link>
              </Button>
            )}
          </div>
        )}
        {connection.tools.length > 0 && (
          <div>
            <Button
              variant="ghost"
              size="sm"
              className="-ml-3"
              aria-expanded={open}
              onClick={() => setOpen(!open)}
            >
              {connection.tools.length} 个工具
              <Icon name={open ? "chevron-down" : "chevron-right"} />
            </Button>
            {open && (
              <ul className="mt-1 flex flex-col gap-1">
                {connection.tools.map((tool) => (
                  <li key={tool.name} className="flex min-w-0 items-baseline gap-2">
                    <span className="shrink-0 font-mono text-mono-sm">{tool.name}</span>
                    {tool.description && (
                      <span className="min-w-0 truncate text-label-sm text-muted-foreground">
                        {tool.description}
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </div>
        )}
      </div>
    </li>
  );
}

function ConnectionList({
  connections,
  chats,
  focus,
}: {
  connections: Connection[];
  chats: readonly Chat[];
  focus?: string | undefined;
}) {
  return (
    <Card className="gap-0 p-0">
      <ul className="divide-y">
        {connections.map((connection) => (
          <ConnectionRow
            key={connection.id}
            connection={connection}
            chats={chats}
            open={connection.id === focus}
          />
        ))}
      </ul>
    </Card>
  );
}

const groupTitle = "text-label-md text-muted-foreground";

/**
 * 「连接」页面的内容。
 * @param props.chats 对话列表，用来找等待凭证的卡片在哪个页面
 * @param props.focus 要展开的那条连接的 id（从 Bot 详情点过来时）
 */
export function TeamConnectionsView({
  connections,
  bots,
  chats,
  focus,
}: {
  connections: Connection[];
  bots: Bot[];
  chats: Chat[];
  focus?: string | undefined;
}) {
  if (connections.length === 0)
    return (
      <EmptyState botId={PLACEHOLDER_BOT_ID} title="还没有连接">
        在对话里让 Bot 接上 GitHub 这类服务。
        <StartActions kind="connections" />
      </EmptyState>
    );
  const [team, ...own] = groupConnections(connections, bots);
  return (
    <div className="flex flex-col gap-6">
      <section className="flex flex-col gap-2">
        <h2 className={groupTitle}>团队共享</h2>
        {team!.connections.length > 0 ? (
          <ConnectionList connections={team!.connections} chats={chats} focus={focus} />
        ) : (
          <p className="text-body-sm text-muted-foreground">
            还没有团队共享的连接。加连接时跟 Bot 说「所有 Bot 都能用」，它会加成团队共享的。
          </p>
        )}
      </section>
      {own.length > 0 && (
        <section className="flex flex-col gap-4">
          <h2 className={groupTitle}>各个 Bot 自己的</h2>
          {own.map((group) =>
            group.kind === "bot" ? (
              <div key={group.botId} className="flex flex-col gap-2">
                <div className="flex items-center gap-2 text-label-lg">
                  <BotAvatar id={group.botId} size={20} />
                  {group.bot?.name ?? "已删除的 Bot"}
                </div>
                <ConnectionList connections={group.connections} chats={chats} focus={focus} />
              </div>
            ) : null,
          )}
        </section>
      )}
    </div>
  );
}
