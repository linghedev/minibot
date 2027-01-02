/**
 * 设计稿：挂在 `/design` 下，用和正式版同一套页面组件（`views/`），数据来自 `design/store.ts` 的假后端。
 * 这里的每个容器只做三件事：从假数据里取出页面要的东西、把页面的回调接到假后端、处理跳转。
 * 正式版的页面（`pages/`）做的是同样的事，只是数据来自 server。
 * 由 routes.tsx 按需加载，正式页面的打包不含这些代码。
 */
import { defaultWebSettings } from "@minibot/protocol/api";
import { ChatSession, useChatState } from "#components/chat/session.tsx";
import { type ReactNode, useMemo, useState } from "react";
import { Route, Routes, useLocation, useNavigate, useParams, useSearchParams } from "react-router";
import { BotFrame, type BotTab } from "#components/layout/bot-header.tsx";
import { onlinePi } from "#lib/skills/skills.ts";
import { botMentionCandidate, workspaceStatus } from "#lib/bots/workspace.ts";
import { unavailableModels } from "#lib/chats/availability.ts";
import type { ConversationDirectory } from "#components/chat/conversation.tsx";
import type { MentionCandidate } from "#components/chat/composer.tsx";
import { NewBotDialog, NewChatDialog } from "#components/bots/create-dialogs.tsx";
import { FileTextProvider, FileTextView } from "#components/files/file-preview.tsx";
import { BotLooksProvider } from "#components/graphics/bot-avatar.tsx";
import { NotFound, PLACEHOLDER_BOT_ID, Shell } from "#components/layout/layout.tsx";
import type { ModelLogin } from "#components/models/model-login.tsx";
import { useDesignSidebar } from "./sidebar.ts";
import type { Briefing } from "@minibot/protocol/api";
import { briefingChats } from "#lib/briefing/briefing.ts";
import { BriefingView } from "#views/briefing.tsx";
import { Sidebar } from "#components/layout/sidebar.tsx";
import { movedPages } from "#components/layout/moved-pages.tsx";
import { designTeamMemory } from "./team-memory.ts";
import { DesignUsage } from "./usage.tsx";
import { DesignIm, useDesignImHistory } from "./im.tsx";
import { designUpload } from "./attachments.tsx";
import { designDeliverables, designDeliverMessage, designFileText } from "./deliverables.ts";
import { DESIGN_CONNECTIONS, designFillSecret } from "./connections.tsx";
import { DesignDoc, designDocs } from "./docs.tsx";
import { Gallery } from "./gallery.tsx";
import { DesignReads } from "./reads.tsx";
import { actions, useDesign } from "./store.ts";
import {
  type TeamSection,
  type SettingsSection,
  SETTINGS_SECTIONS,
  settingsRoute,
  PathBaseProvider,
  paths,
} from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { SettingsContent } from "#components/layout/settings-nav.tsx";
import { connectionAnchor, TeamConnectionsView } from "#views/settings/connections.tsx";
import { LibraryView, LibraryResults } from "#views/library.tsx";
import { TeamMemoryView } from "#views/settings/memory.tsx";
import { TeamSkillsView, SkillDetailView, SkillFileView } from "#views/settings/skills.tsx";
import { BotChatView } from "#views/bot/chat.tsx";
import { BotDetailsView } from "#views/bot/details.tsx";
import { BotRoutinesView } from "#views/bot/routines.tsx";
import { routineTarget, routineTargetText } from "#lib/routines/routines.ts";
import { RoutineHistoryView } from "#views/bot/routine-history.tsx";
import { historyFilter } from "#views/bot/routine-history.logic.ts";
import type { RoutineOccurrence } from "@minibot/protocol/api";
import { BotSettingsView } from "#views/bot/settings.tsx";
import { GroupChatView } from "#views/chat/group-chat.tsx";
import {
  DesignDeviceApprovals,
  DesignDevices,
  useDesignDeviceMessages,
  useDesignDeviceRoutines,
  useDesignDeviceVariant,
} from "./devices.tsx";
import type { Bot, ChatImpact, FileRef, Owner, Skill } from "@minibot/protocol/api";
import { EntryCard, LoginView, SetupView } from "#views/auth/onboarding.tsx";
import { ResetPasswordView } from "#views/auth/reset-password.tsx";
import { SettingsView } from "#views/settings/settings.tsx";
import { commonTimezones } from "#lib/text/timezones.ts";
import { DESIGN_SKILLS } from "./skills.ts";

const BASE = "/design";
const to = paths(BASE);
const TIMEZONES = [
  "Asia/Shanghai",
  "Asia/Tokyo",
  "Asia/Singapore",
  "Europe/London",
  "America/Los_Angeles",
  "UTC",
];

const CONNECTION_IDS = new Set(DESIGN_CONNECTIONS.map((c) => c.id));

// 只留这个 Bot 自己的技能和连接。
const ownedBy = (botId: string, owner: Owner) => owner.kind === "bot" && owner.botId === botId;

// 预览文件：报告和脚本有假内容，别的文件显示成没取到。
function DesignFileText({ file }: { file: FileRef }) {
  const text = designFileText(file.id);
  return (
    <FileTextView
      file={file}
      text={text}
      error={text === undefined ? "设计稿里没有这个文件的内容" : undefined}
    />
  );
}

const renderDesignFileText = (file: FileRef) => <DesignFileText file={file} />;

function useDir(): ConversationDirectory {
  const s = useDesign();
  const meId = useDesignDeviceVariant() === "viewer" ? "li" : s.meId;
  return useMemo(
    () => ({
      meId,
      onRetry: actions.retry,
      refreshWorkspace: actions.refreshWorkspace,
      providers: s.providers,
      defaultModel: s.defaultModel,
      bots: new Map(s.bots.map((b) => [b.id, b])),
      members: new Map(s.members.map((m) => [m.id, m])),
      offline: new Set(s.bots.filter((b) => workspaceStatus(b) !== "ready").map((b) => b.id)),
      unavailable: unavailableModels(s.bots, s.providers, s.defaultModel),
      skills: DESIGN_SKILLS.list,
      pi: onlinePi(s.machines),
      connections: CONNECTION_IDS,
    }),
    [meId, s.bots, s.members, s.machines, s.providers, s.defaultModel],
  );
}

function useCandidates(): MentionCandidate[] {
  const s = useDesign();
  return s.bots.map((b) =>
    botMentionCandidate(
      b,
      s.machines.find((m) => m.id === b.machineId),
    ),
  );
}

// 设计稿直接引用模拟消息的编号，跳转和重试都能回到原回复。
function designBriefing(s: ReturnType<typeof useDesign>, memberId: string, asOf: number): Briefing {
  const visible = briefingChats(s.chats, memberId);
  const date = new Intl.DateTimeFormat("sv-SE", { timeZone: s.timezone });
  const today: Briefing["today"] = { succeeded: 0, partial: 0, failed: 0, running: 0, lost: 0 };
  const activity: Briefing["activity"] = [];
  const pending: Briefing["pending"] = [];
  for (const { run, author, chatId, id } of s.messages) {
    if (!run || run.status === "cancelled" || author.kind !== "bot" || !visible.has(chatId))
      continue;
    const { status } = run;
    const at = run.endedAt ?? run.startedAt;
    const source = { chatId, botId: author.id, messageId: id, at };
    if (status === "running" || status === "lost" || date.format(at) === date.format(asOf)) {
      today[status]++;
      activity.push({ ...source, status });
    }
    if (status === "partial" || status === "failed")
      pending.push({ ...source, id, kind: "reply", status });
  }
  return {
    asOf,
    timezone: s.timezone,
    today,
    activity: activity.toReversed(),
    pending: pending.toReversed(),
  };
}

function DesignShell({ children }: { children: ReactNode }) {
  const s = useDesign();
  const looks = useMemo(
    () => new Map(s.bots.flatMap((b) => (b.avatar ? [[b.id, b.avatar] as const] : []))),
    [s.bots],
  );
  const now = useNow(false);
  const navigate = useNavigate();
  const [newBot, setNewBot] = useState(false);
  const [newChat, setNewChat] = useState(false);
  const sidebarState = useDesignSidebar();
  const viewer = useDesignDeviceVariant() === "viewer";
  const me = s.members.find((m) => m.id === (viewer ? "li" : s.meId))!;
  const sidebar = (
    <Sidebar
      bots={s.bots}
      briefing={
        <BriefingView
          memberId={me.id}
          chats={s.chats}
          bots={s.bots}
          data={designBriefing(s, me.id, now)}
        />
      }
      members={s.members}
      chats={s.chats}
      {...sidebarState}
      me={me}
      now={now}
      onNewBot={() => setNewBot(true)}
      onNewChat={() => setNewChat(true)}
    />
  );
  return (
    <BotLooksProvider value={looks}>
      <FileTextProvider value={renderDesignFileText}>
        <Shell sidebar={sidebar}>
          <ChatSession
            key={me.id}
            chats={s.chats}
            bots={s.bots}
            upload={designUpload}
            onNewBot={() => setNewBot(true)}
          >
            {children}
          </ChatSession>
          <NewBotDialog
            open={newBot}
            onOpenChange={setNewBot}
            providers={s.providers}
            defaultModel={s.defaultModel}
            takenNames={new Set(s.bots.map((b) => b.name))}
            onCreate={(draft) => navigate(to.bot(actions.createBot(draft)))}
          />
          <NewChatDialog
            open={newChat}
            onOpenChange={setNewChat}
            meId={me.id}
            members={{ data: s.members }}
            bots={{ data: s.bots }}
            onCreate={async (body) => navigate(to.chat(await actions.createChat(body)))}
          />
        </Shell>
      </FileTextProvider>
    </BotLooksProvider>
  );
}

function DesignBot({ tab }: { tab: BotTab }) {
  const s = useDesign();
  const dir = useDir();
  const candidates = useCandidates();
  const now = useNow(false);
  const navigate = useNavigate();
  const history = useDesignImHistory(now);
  const [routineParams, setRoutineParams] = useSearchParams();
  const filter = tab === "routines" ? historyFilter(routineParams) : undefined;
  const { botId } = useParams();
  const bot = s.bots.find((b) => b.id === botId);
  const deviceMessages = useDesignDeviceMessages(bot?.chatId);
  const deviceRoutines = useDesignDeviceRoutines(s.routines);
  if (!bot) return <NotFound what=" Bot" />;
  const machine = s.machines.find((m) => m.id === bot.machineId);
  const routines = deviceRoutines.filter((r) => r.botId === bot.id);
  const messages = [...s.messages.filter((m) => m.chatId === bot.chatId), ...deviceMessages];
  // file-server 的对话末尾多一条带文件卡片的回复（D2），和 `design/deliverables.ts` 里的假成果对应。
  if (bot.id === "bot-fs-26") {
    const demo = designDeliverMessage(bot.chatId, bot.id, now);
    messages.push({
      ...demo,
      parts: demo.parts.map((p) =>
        p.kind === "deliverable" && s.removedDeliverables.has(p.deliverableId)
          ? { ...p, removed: true }
          : p,
      ),
    });
    messages.push(...history.messages(bot.id, bot.chatId, dir.meId));
  }
  const mentions = new Set([...s.bots.map((b) => b.name), ...s.members.map((m) => m.name)]);
  return (
    <BotFrame
      key={bot.id}
      bot={bot}
      active={tab}
      chat={
        <>
          <BotChatView
            bot={bot}
            candidates={candidates}
            running={messages.some((m) => m.run?.status === "running")}
            messages={messages}
            dir={{ ...dir, im: history.im }}
            now={now}
            onSend={(text, _files, replyTo) => actions.send(bot.chatId, text, replyTo)}
            onFillSecret={designFillSecret}
            upload={designUpload}
          />
          {history.sheet}
        </>
      }
    >
      {tab === "details" && (
        <BotDetailsView
          bot={bot}
          usage={<DesignUsage key={bot.id} botId={bot.id} />}
          machine={machine}
          now={now}
          skills={{ list: DESIGN_SKILLS.list.filter((skill) => ownedBy(bot.id, skill.owner)) }}
          connections={{ list: DESIGN_CONNECTIONS.filter((c) => ownedBy(bot.id, c.owner)) }}
        />
      )}
      {filter && (
        <RoutineHistoryView
          bot={bot}
          filtered={!!(filter.routineId || filter.occurrence)}
          items={s.messages
            .flatMap((m): RoutineOccurrence[] => {
              const author = m.author;
              if (
                author.kind !== "routine" ||
                author.botId !== bot.id ||
                (filter.routineId && author.id !== filter.routineId) ||
                (filter.occurrence && m.id !== filter.occurrence)
              )
                return [];
              const routine = routines.find((r) => r.id === author.id);
              const replies = s.messages.filter(
                (r) => m.fireId && m.fireId === r.fireId && r.author.kind === "bot",
              );
              const status = replies[0]?.run?.status ?? "succeeded";
              return [
                {
                  id: m.id,
                  botId: bot.id,
                  chatId: m.chatId,
                  routineId: author.id,
                  name: author.name,
                  instruction:
                    routine?.instruction ?? m.parts.find((p) => p.kind === "text")?.text ?? "",
                  revision: routine?.revision ?? 1,
                  timezone: routine?.schedule?.timezone ?? "Asia/Shanghai",
                  via: author.via,
                  messageId: m.id,
                  replyIds: replies.map((r) => r.id),
                  status: status === "lost" ? "interrupted" : status,
                  startedAt: m.createdAt,
                  ...(author.via === "schedule" && { scheduledAt: m.createdAt }),
                  ...(m.fireId && { fireId: m.fireId }),
                },
              ];
            })
            .toReversed()}
          onBack={() => setRoutineParams({})}
          onAll={() => setRoutineParams({ history: "all" })}
        />
      )}
      {tab === "routines" && !filter && (
        <BotRoutinesView
          bot={bot}
          routines={routines}
          mentions={mentions}
          now={now}
          chatName={(chatId) => routineTargetText(routineTarget({ chatId }, bot, s.chats))}
          onToggle={actions.setRoutineEnabled}
          onHistory={(id) => setRoutineParams(id ? { routineId: id } : { history: "all" })}
          onTrigger={(id) => {
            const r = s.routines.find((x) => x.id === id);
            if (!r) return;
            actions.triggerRoutine(id);
            navigate(r.chatId === bot.chatId ? to.bot(bot.id) : to.chat(r.chatId));
          }}
          onDelete={actions.deleteRoutine}
        />
      )}
      {tab === "library" && <DesignLibrary bot={bot} />}
      {tab === "settings" && (
        <BotSettingsView
          im={<DesignIm bot={bot} bots={s.bots} />}
          bot={bot}
          machine={machine}
          machines={{ data: s.machines }}
          providers={s.providers}
          defaultModel={s.defaultModel}
          takenNames={new Set(s.bots.filter((b) => b.id !== bot.id).map((b) => b.name))}
          routines={{ data: routines }}
          onSave={(draft) => actions.updateBot(bot.id, draft)}
          onMove={(machineId) => actions.moveBot(bot.id, machineId)}
          onDelete={() => {
            actions.deleteBot(bot.id);
            return navigate(to.home);
          }}
        />
      )}
    </BotFrame>
  );
}

function DesignChat() {
  const s = useDesign();
  const dir = useDir();
  const candidates = useCandidates();
  const now = useNow(false);
  const navigate = useNavigate();
  const { chatId } = useParams();
  const { draft } = useChatState(chatId!);
  const deviceMessages = useDesignDeviceMessages(chatId);
  // 确认弹窗打开时算一次要删掉什么，和正式页面打开时才向 server 要一样。
  const [impact, setImpact] = useState<ChatImpact>();
  const chat = s.chats.find((c) => c.id === chatId);
  if (chat?.kind !== "group") return <NotFound what="群聊" />;
  return (
    <GroupChatView
      key={chat.id}
      chat={chat}
      bots={{ data: s.bots }}
      messages={[...s.messages.filter((m) => m.chatId === chat.id), ...deviceMessages]}
      dir={dir}
      now={now}
      candidates={candidates}
      onSend={(text, ids, replyTo, _requestId, mentions) => {
        const files = draft
          .snapshot()
          .attached.flatMap((item) =>
            item.state === "done" && ids.includes(item.file.id) ? [item.file] : [],
          );
        actions.send(chat.id, text, replyTo, mentions, dir.meId, files);
      }}
      onSave={(body) => actions.updateChat(chat.id, body)}
      onMembership={(joined) => actions.membership(chat.id, dir.meId, joined)}
      onStop={actions.stopRun}
      onFillSecret={designFillSecret}
      upload={designUpload}
      menu={{
        impact: impact ? { data: impact } : {},
        botName: (botId) => dir.bots.get(botId)?.name,
        onOpen: () => {
          setImpact(undefined);
          setTimeout(() => setImpact(actions.chatImpact(chat.id)), 400);
        },
        onDelete: async () => {
          await actions.deleteChat(chat.id);
          void navigate(to.home);
        },
      }}
    />
  );
}

// 团队设置里的「技能」：地址里有 `skillId` 时是这条技能的详情，否则是列表。文件的内容直接从假数据里找。
function DesignSkills({
  skills,
  bots,
  now,
}: {
  skills: readonly Skill[];
  bots: readonly Bot[];
  now: number;
}) {
  const { skillId } = useParams();
  if (!skillId) return <TeamSkillsView skills={skills} bots={bots} now={now} />;
  const skill = DESIGN_SKILLS.details.find((d) => d.id === skillId);
  if (!skill) return <NotFound what="技能" />;
  const botName = (id: string | undefined) =>
    id ? bots.find((b) => b.id === id)?.name : undefined;
  return (
    <SkillDetailView
      skill={skill}
      ownerName={skill.owner.kind === "bot" ? botName(skill.owner.botId) : undefined}
      updatedByName={botName(skill.updatedBy)}
      now={now}
      renderContent={(file) => (
        <SkillFileView
          file={file}
          content={
            DESIGN_SKILLS.files.find((f) => f.id === skill.id && f.content.path === file.path)
              ?.content
          }
        />
      )}
    />
  );
}

// 两个入口共用交付记录和删除状态，附件只出现在对话里。
function DesignLibrary({ bot }: { bot?: Bot }) {
  const s = useDesign();
  const now = useNow(false);
  const [params] = useSearchParams();
  const items = params.has("empty") ? [] : designDeliverables(now);
  const [docs, change] = useState(() => designDocs(now));
  return (
    <LibraryView bot={bot}>
      {(filter) => {
        const query = filter.q?.toLowerCase();
        const matches = items.filter((item) => {
          if (filter.kind === "doc" || filter.kind === "trash") return false;
          if (s.removedDeliverables.has(item.id) || (bot && item.botId !== bot.id)) return false;
          if (filter.kind && (filter.kind === "image") !== (item.file.preview === "image"))
            return false;
          if (!query) return true;
          const fields = [item.file.name, item.note];
          if (!bot) fields.push(item.botName, s.bots.find((b) => b.id === item.botId)?.name);
          return fields.some((text) => text?.toLowerCase().includes(query));
        });
        return (
          <LibraryResults
            bot={bot}
            bots={s.bots}
            chats={s.chats}
            filter={filter}
            items={matches}
            docs={
              params.has("empty") || filter.kind === "file" || filter.kind === "image"
                ? []
                : docs.filter((doc) => {
                    if (
                      (filter.kind === "trash") !== (doc.trashedAt !== null) ||
                      (bot && doc.botId !== bot.id)
                    )
                      return false;
                    return (
                      !query ||
                      [doc.title, doc.summary, doc.botName].some((field) =>
                        field.toLowerCase().includes(query),
                      )
                    );
                  })
            }
            onManage={
              bot
                ? undefined
                : (doc, body) =>
                    change((prev) =>
                      body.op === "purge"
                        ? prev.filter((d) => d.id !== doc.id)
                        : prev.map((d) =>
                            d.id !== doc.id
                              ? d
                              : body.op === "maintainer"
                                ? { ...d, maintainer: body.botId }
                                : { ...d, trashedAt: body.op === "trash" ? Date.now() : null },
                          ),
                    )
            }
            now={now}
            timezone={s.timezone}
            onDelete={(item) => actions.deleteDeliverable(item.id)}
          />
        );
      }}
    </LibraryView>
  );
}

// 地址带 ?empty 时显示团队设置里对应页面的空状态。
function DesignTeam({ section }: { section: TeamSection }) {
  const s = useDesign();
  const now = useNow(false);
  const [params] = useSearchParams();
  const { hash } = useLocation();
  const empty = params.has("empty");
  const connections = empty ? [] : DESIGN_CONNECTIONS;
  return (
    <SettingsContent section={section}>
      {section === "memory" && (
        <TeamMemoryView
          memory={designTeamMemory(empty ? "" : s.memory, now)}
          bots={s.bots}
          now={now}
        />
      )}
      {section === "skills" && (
        <DesignSkills skills={empty ? [] : DESIGN_SKILLS.list} bots={s.bots} now={now} />
      )}
      {section === "connections" && (
        <TeamConnectionsView
          connections={connections}
          bots={s.bots}
          chats={s.chats}
          focus={connections.find((c) => hash === `#${connectionAnchor(c.id)}`)?.id}
        />
      )}
    </SettingsContent>
  );
}

function designLogin(s: ReturnType<typeof useDesign>): ModelLogin {
  return {
    provider: s.providers.find((p) => p.id === s.login?.providerId),
    step: s.login?.step,
    start: actions.connect,
    answer: actions.answer,
    retry: actions.retryLogin,
    close: actions.closeLogin,
  };
}

function DesignSettings({ section }: { section: SettingsSection }) {
  const s = useDesign();
  const navigate = useNavigate();
  const now = useNow(false);
  const [updatedAt, setUpdatedAt] = useState(Date.now);
  const [web, setWeb] = useState(defaultWebSettings);
  return (
    <SettingsView
      usage={<DesignUsage />}
      web={{
        data: {
          value: web,
          onSave: (input) =>
            setWeb({
              ...input,
              revision: input.revision + 1,
              providers: input.providers.map(({ id, kind, name, baseUrl }) => ({
                id,
                kind,
                name,
                baseUrl,
              })),
            }),
        },
      }}
      im={<DesignIm bots={s.bots} />}
      section={section}
      models={{
        data: {
          providers: s.providers,
          defaultModel: s.defaultModel,
          bots: s.bots,
          updatedAt,
          onRefresh: () => setUpdatedAt(Date.now()),
          login: designLogin(s),
          onDisconnect: actions.disconnect,
          onDefaultModel: actions.setDefaultModel,
        },
      }}
      team={{
        data: {
          timezone: s.timezone,
          timezones: TIMEZONES,
          commonTimezones: commonTimezones(s.timezone, "Asia/Shanghai"),
          fileBytes: 67 * 1024,
        },
      }}
      members={{ data: s.members }}
      me={s.members.find((m) => m.id === s.meId)!}
      resets={s.resets}
      invite={s.invite}
      now={now}
      onTimezone={actions.setTimezone}
      onInvite={actions.createInvite}
      onLogout={() => navigate(to.login)}
      onChangePassword={actions.changePassword}
      onReset={actions.createReset}
      onRemove={actions.removeMember}
    />
  );
}

function DesignSetup() {
  const s = useDesign();
  const navigate = useNavigate();
  const [created, setCreated] = useState(false);
  // 向导从没有凭证的状态开始，不使用设置页预先接入的提供方。
  const [connected, setConnected] = useState<string[]>([]);
  if (!created)
    return (
      <SetupView
        kind="account"
        hostBotId={PLACEHOLDER_BOT_ID}
        onCreateAccount={() => setCreated(true)}
      />
    );
  return (
    <SetupView
      kind="models"
      hostBotId={PLACEHOLDER_BOT_ID}
      providers={s.providers.map((p) => ({ ...p, connected: connected.includes(p.id) }))}
      login={{
        ...designLogin(s),
        close() {
          const login = s.login;
          if (login?.step.kind === "done") setConnected([...connected, login.providerId]);
          actions.closeLogin();
        },
      }}
      onFinish={(model) => {
        actions.setDefaultModel(model);
        void navigate(to.bot("bot-host-35"));
      }}
    />
  );
}

function DesignLogin({ mode }: { mode: "login" | "invite" }) {
  const navigate = useNavigate();
  const { token } = useParams();
  const [error, setError] = useState<string>();
  // 邀请失效时的样子：地址里的 token 写 expired。
  if (mode === "invite" && token === "expired")
    return (
      <EntryCard
        botId={PLACEHOLDER_BOT_ID}
        mood="sad"
        title="这条邀请用不了"
        description="这条邀请已经过期，请让团队里的人重新生成一条"
      />
    );
  return (
    <LoginView
      mode={mode}
      hostBotId={PLACEHOLDER_BOT_ID}
      error={error}
      onSubmit={(account) =>
        account.password === "wrongpass"
          ? setError("邮箱或密码不对。")
          : navigate(to.bot("bot-host-35"))
      }
    />
  );
}

// 重置链接失效的几种原因，和 server 给的一样。地址里的 token 写成这几个词之一就显示对应的原因。
const RESET_REASONS: Record<string, string> = {
  used: "这条重置链接已经用过了。忘了新密码的话，请让同事重新生成一条",
  expired: "这条重置链接已经过期，请让同事重新生成一条",
  revoked:
    "这条重置链接已经作废：之后又生成过新的，或者密码已经改过了。还需要的话，请用最新的那一条或让同事重新生成",
};

function DesignReset() {
  const s = useDesign();
  const navigate = useNavigate();
  const { token = "" } = useParams();
  const reason = RESET_REASONS[token];
  if (reason)
    return (
      <EntryCard
        botId={PLACEHOLDER_BOT_ID}
        mood="sad"
        title="这条重置链接用不了"
        description={reason}
      />
    );
  return (
    <ResetPasswordView
      member={s.members.find((m) => m.id === "li") ?? s.members[0]!}
      hostBotId={PLACEHOLDER_BOT_ID}
      onSubmit={() => navigate(to.bot("bot-host-35"))}
    />
  );
}

const page = (element: ReactNode) => (
  <DesignDeviceApprovals>
    <DesignShell>{element}</DesignShell>
  </DesignDeviceApprovals>
);

/** 设计稿的入口组件，由 routes.tsx 挂在 `/design/*`。 */
export default function DesignApp() {
  return (
    <PathBaseProvider value={BASE}>
      <Routes>
        <Route path="setup" element={<DesignSetup />} />
        <Route path="login" element={<DesignLogin mode="login" />} />
        <Route path="invite/:token" element={<DesignLogin mode="invite" />} />
        <Route path="reset/:token" element={<DesignReset />} />
        <Route index element={page(<Gallery />)} />
        <Route path="bots/:botId" element={page(<DesignBot tab="chat" />)} />
        <Route path="bots/:botId/details" element={page(<DesignBot tab="details" />)} />
        <Route path="bots/:botId/routines" element={page(<DesignBot tab="routines" />)} />
        <Route path="bots/:botId/library" element={page(<DesignBot tab="library" />)} />
        <Route path="bots/:botId/settings" element={page(<DesignBot tab="settings" />)} />
        <Route path="chats/:chatId" element={page(<DesignChat />)} />
        <Route path="devices" element={page(<DesignDevices />)} />
        <Route path="library" element={page(<DesignLibrary />)} />
        <Route path="docs/:docId" element={page(<DesignDoc />)} />
        <Route path="settings/team/memory" element={page(<DesignTeam section="memory" />)} />
        <Route
          path="settings/team/skills/:skillId?"
          element={page(<DesignTeam section="skills" />)}
        />
        <Route
          path="settings/team/connections"
          element={page(<DesignTeam section="connections" />)}
        />
        {movedPages.map(({ path, element }) => (
          <Route key={path} path={path} element={element} />
        ))}
        {SETTINGS_SECTIONS.map((section) => (
          <Route
            key={section}
            path={settingsRoute(section)}
            element={page(<DesignSettings key={section} section={section} />)}
          />
        ))}
        <Route path="reads" element={page(<DesignReads />)} />
        <Route path="*" element={page(<NotFound what="页面" />)} />
      </Routes>
    </PathBaseProvider>
  );
}
