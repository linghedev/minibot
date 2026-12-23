/**
 * 看板页（D6）：一页只读的总览，四个标签各有自己的地址（`routes.tsx`）。这里只按标签取数据、交给 `views/board/` 下对应的界面。
 * 哪些事件之后重新取由 `lib/live/events.ts` 处理。
 */
import type { SkillFile } from "@minibot/protocol/api";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "react-router";
import { deliverableWhere } from "#components/files/deliverable-list.tsx";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { ApiFailure, errorText } from "#lib/errors.ts";
import { type BoardTab, usePaths } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { connectionQueries } from "#lib/connections/queries.ts";
import { fileQueries } from "#lib/files/queries.ts";
import { teamMemoryQueries } from "#lib/team-memory/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { skillQueries } from "#lib/skills/queries.ts";
import { useNow } from "#lib/use-now.ts";
import { BoardConnectionsView, connectionAnchor } from "#views/board/connections.tsx";
import { BoardDeliverablesView } from "#views/board/deliverables.tsx";
import { BoardFrame } from "#views/board/frame.tsx";
import { BoardMemoryView } from "#views/board/memory.tsx";
import { BoardSkillsView, SkillDetailView, SkillFileView } from "#views/board/skills.tsx";

// 几份数据都取到了才显示；有一份出错就显示它的原因和「重试」（重试时把出错的几份都重新取）。
function useAll<
  T extends Record<string, { data?: unknown; error: unknown; refetch: () => unknown }>,
>(queries: T) {
  const list = Object.values(queries);
  const failed = list.filter((q) => q.error);
  return {
    error: failed[0]?.error,
    retry: () => failed.forEach((q) => void q.refetch()),
  };
}

function MemoryTab() {
  const now = useNow(false);
  const memory = useQuery(teamMemoryQueries.memory());
  const bots = useQuery(botQueries.list());
  const all = useAll({ memory, bots });
  if (!memory.data || !bots.data)
    return all.error ? (
      <LoadError what="记忆" error={errorText(all.error)} onRetry={all.retry} />
    ) : (
      <Loading />
    );
  return <BoardMemoryView memory={memory.data} bots={bots.data} now={now} />;
}

function DeliverablesTab() {
  const paths = usePaths();
  const now = useNow(false);
  const items = useInfiniteQuery(fileQueries.teamDeliverables());
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const settings = useQuery(settingsQueries.settings());
  if (!items.data || !bots.data || !chats.data || !settings.data) {
    const failed = [items, bots, chats, settings].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="成果"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const chatList = chats.data;
  return (
    <BoardDeliverablesView
      items={items.data.pages.flat()}
      bots={new Map(bots.data.map((b) => [b.id, b]))}
      now={now}
      timezone={settings.data.timezone}
      where={(item) => deliverableWhere(item, chatList, paths)}
      more={{
        hasMore: items.hasNextPage,
        loading: items.isFetchingNextPage,
        error: items.isFetchNextPageError ? errorText(items.error) : undefined,
        onLoad: () => void items.fetchNextPage({ cancelRefetch: false }),
      }}
    />
  );
}

// 技能里一个文件的内容，点开那一行时才取；二进制文件不取。
function SkillFileContent({ skillId, file }: { skillId: string; file: SkillFile }) {
  const content = useQuery({ ...skillQueries.file(skillId, file.path), enabled: file.text });
  return (
    <SkillFileView
      file={file}
      content={content.data}
      error={content.isError ? errorText(content.error) : undefined}
    />
  );
}

// 一条技能的详情（`/board/skills/:skillId`）。归属和装它的 Bot 的名称从 Bot 列表里找，还没取到时不写。
function SkillDetailTab({ id, now }: { id: string; now: number }) {
  const detail = useQuery(skillQueries.detail(id));
  const bots = useQuery(botQueries.list());
  if (!detail.data) {
    if (detail.error instanceof ApiFailure && detail.error.status === 404)
      return <NotFound what="技能" />;
    return detail.isError ? (
      <LoadError
        what="技能"
        error={errorText(detail.error)}
        onRetry={() => void detail.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const botName = (botId: string | undefined) =>
    botId ? bots.data?.find((b) => b.id === botId)?.name : undefined;
  const owner = detail.data.owner;
  return (
    <SkillDetailView
      skill={detail.data}
      ownerName={owner.kind === "bot" ? botName(owner.botId) : undefined}
      updatedByName={botName(detail.data.updatedBy)}
      now={now}
      renderContent={(file) => <SkillFileContent skillId={id} file={file} />}
    />
  );
}

// 「技能」（D4）：地址里有 `skillId` 时是这条技能的详情，否则是列表。
function SkillsTab() {
  const { skillId } = useParams();
  const skills = useQuery({ ...skillQueries.list(), enabled: !skillId });
  const bots = useQuery(botQueries.list());
  const now = useNow(false);
  if (skillId) return <SkillDetailTab id={skillId} now={now} />;
  if (!skills.data)
    return skills.isError ? (
      <LoadError
        what="技能"
        error={errorText(skills.error)}
        onRetry={() => void skills.refetch()}
      />
    ) : (
      <Loading />
    );
  return <BoardSkillsView skills={skills.data} bots={bots.data} now={now} />;
}

// 「连接」（D5）：连接列表，加上写组头用的 Bot 列表、找卡片所在页面用的对话列表。地址带 `#connection-<id>` 时展开那一条。
function ConnectionsTab() {
  const connections = useQuery(connectionQueries.list());
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const { hash } = useLocation();
  if (!connections.data)
    return connections.isError ? (
      <LoadError
        what="连接"
        error={errorText(connections.error)}
        onRetry={() => void connections.refetch()}
      />
    ) : (
      <Loading />
    );
  const focus = connections.data.find((c) => hash === `#${connectionAnchor(c.id)}`)?.id;
  return (
    <BoardConnectionsView
      connections={connections.data}
      bots={bots.data ?? []}
      chats={chats.data ?? []}
      focus={focus}
    />
  );
}

/**
 * 看板页。
 * @param props.tab 当前是哪个标签，由路由表按地址给
 */
export function BoardPage({ tab }: { tab: BoardTab }) {
  return (
    <BoardFrame>
      {tab === "memory" && <MemoryTab />}
      {tab === "skills" && <SkillsTab />}
      {tab === "connections" && <ConnectionsTab />}
      {tab === "deliverables" && <DeliverablesTab />}
    </BoardFrame>
  );
}
