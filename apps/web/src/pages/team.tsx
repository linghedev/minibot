/**
 * 团队设置的只读页面，按当前地址取团队记忆、技能或连接，展开技能文件时再取内容。
 * 哪些事件之后重新取由 `lib/live/events.ts` 处理。
 */
import type { SkillFile } from "@minibot/protocol/api";
import { useQuery } from "@tanstack/react-query";
import { useLocation, useParams } from "react-router";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { ApiFailure, errorText } from "#lib/errors.ts";
import type { TeamSection } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { connectionQueries } from "#lib/connections/queries.ts";
import { teamMemoryQueries } from "#lib/team-memory/queries.ts";
import { skillQueries } from "#lib/skills/queries.ts";
import { useNow } from "#lib/use-now.ts";
import { TeamConnectionsView, connectionAnchor } from "#views/settings/connections.tsx";
import { SettingsContent } from "#components/layout/settings-nav.tsx";
import { TeamMemoryView } from "#views/settings/memory.tsx";
import { TeamSkillsView, SkillDetailView, SkillFileView } from "#views/settings/skills.tsx";

function MemoryTab() {
  const now = useNow(false);
  const memory = useQuery(teamMemoryQueries.memory());
  const bots = useQuery(botQueries.list());
  if (!memory.data)
    return memory.isError ? (
      <LoadError
        what="团队记忆"
        error={errorText(memory.error)}
        onRetry={() => void memory.refetch()}
      />
    ) : (
      <Loading />
    );
  return <TeamMemoryView memory={memory.data} bots={bots.data ?? []} now={now} />;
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

// 一条技能的详情（`/settings/team/skills/:skillId`）。归属和装它的 Bot 的名称从 Bot 列表里找，还没取到时不写。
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
  return <TeamSkillsView skills={skills.data} bots={bots.data} now={now} />;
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
    <TeamConnectionsView
      connections={connections.data}
      bots={bots.data ?? []}
      chats={chats.data ?? []}
      focus={focus}
    />
  );
}

/** 只挂载当前一页，切换时其他页面的请求数据留在查询缓存中。 */
export function TeamPage({ section }: { section: TeamSection }) {
  return (
    <SettingsContent section={section}>
      {section === "memory" && <MemoryTab />}
      {section === "skills" && <SkillsTab />}
      {section === "connections" && <ConnectionsTab />}
    </SettingsContent>
  );
}
