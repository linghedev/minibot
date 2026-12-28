/**
 * 设计稿：挂在 `/design` 下，用和正式版同一套页面组件（`views/`），数据来自 `design/store.ts` 的假后端。
 * 这里的每个容器只做三件事：从假数据里取出页面要的东西、把页面的回调接到假后端、处理跳转。
 * 正式版的页面（`pages/`）做的是同样的事，只是数据来自 server。
 * 由 routes.tsx 按需加载，正式页面的打包不含这些代码。
 */
import { MarksContext } from "#components/save-button.tsx";
import type { SavedItem } from "@minibot/protocol/api";
import { SavedView } from "#views/saved.tsx";
import { ChatTaskTodosView } from "#views/chatTaskTodos.tsx";
import type { TeamTodo } from "@minibot/protocol/api";
import { TodosView } from "#views/todos.tsx";
import { ChatExportDialog, ExportPreview } from "#components/chat/chat-export.tsx";
import type { Sprint } from "@minibot/protocol/api";
import { SprintsView } from "#views/sprints.tsx";
import { randomId } from "#lib/id.ts";
import { GlossaryView } from "#views/glossary.tsx";
import { type Term, defaultWebSettings } from "@minibot/protocol/api";
import { AnnouncementsView } from "#views/announcements.tsx";
import { type Announcement } from "@minibot/protocol/api";
import { SkillLibraryView } from "#views/team-skills.tsx";
import { teamSkillExamples } from "@minibot/protocol/api";
import { BlueprintsView } from "#views/blueprints.tsx";
import { blueprintSchema } from "@minibot/protocol/api";
import { BugsView } from "#views/bugs.tsx";
import { type Bug } from "@minibot/protocol/api";
import { IncidentsView } from "#views/incidents.tsx";
import { incidentStatus, type Incident } from "@minibot/protocol/api";
import { MilestonesView } from "#views/milestones.tsx";
import { teamDay } from "#views/milestones.logic.ts";
import { type Milestone } from "@minibot/protocol/api";
import { OncallView } from "#views/oncall.tsx";
import { type OncallShift } from "@minibot/protocol/api";
import { ReleasesView } from "#views/releases.tsx";
import { type Release } from "@minibot/protocol/api";
import { NudgesView } from "#views/nudges.tsx";
import { type Nudge } from "@minibot/protocol/api";
import { WeeklyView, ReportView } from "#views/weekly.tsx";
import { type WeeklyReport } from "@minibot/protocol/api";
import { type Message } from "@minibot/protocol/api";
import { ChatSession } from "#components/chat/session.tsx";
import { changeAgenda, type Agenda } from "@minibot/protocol/api";
import { AgendasView } from "#views/agendas.tsx";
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
import { ReplyProvider } from "#components/canned-replies.tsx";
import { botLook, BotLooksProvider } from "#components/graphics/bot-avatar.tsx";
import { NotFound, PLACEHOLDER_BOT_ID, Shell } from "#components/layout/layout.tsx";
import { ModelLoginDialog } from "#components/models/model-login.tsx";
import { DesignRetros } from "./retros.tsx";
import { ConversationSearchBar } from "#components/chat/conversation-search.tsx";
import { designMatches, useDesignSidebar } from "./sidebar.ts";
import { Sidebar } from "#components/layout/sidebar.tsx";
import { movedPages } from "#components/layout/moved-pages.tsx";
import { designTeamMemory } from "./team-memory.ts";
import { DesignIm, useDesignImHistory } from "./im.tsx";
import { designUpload } from "./attachments.tsx";
import { designDeliverables, designDeliverMessage, designFileText } from "./deliverables.ts";
import { DESIGN_CONNECTIONS, designFillSecret } from "./connections.tsx";
import { DesignDrafts } from "./drafts.tsx";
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
import { DesignKnowledge } from "./knowledge.tsx";
import type { CalendarRecord } from "@minibot/protocol/api";
import { CalendarView } from "#views/calendar.tsx";
import { BookmarksView } from "#views/bookmarks.tsx";
import type { Bookmark } from "@minibot/protocol/api";
import { RolesView } from "#views/roles.tsx";
import type { TeamRole, RoleHandoff } from "@minibot/protocol/api";
import { ApprovalsView } from "#views/approvals.tsx";
import type { TeamApproval } from "@minibot/protocol/api";
import { DecisionList } from "#views/decisions.tsx";
import { ArtifactsView } from "#views/artifacts.tsx";
import { DesignTables } from "./tables.tsx";
import type { BoardTask } from "@minibot/protocol/api";
import { BoardView } from "#views/board.tsx";
import type { Blocker } from "@minibot/protocol/api";
import { BlockersView } from "#views/blockers.tsx";
import { ReleaseChecksView } from "#views/release-checks.tsx";
import { RequestsView } from "#views/requests.tsx";
import type { PoolRequest } from "@minibot/protocol/api";
import { SnippetSaveProvider } from "#components/snippet-editor.tsx";
import type { Snippet } from "@minibot/protocol/api";
import { SnippetsView } from "#views/snippets.tsx";
import { StandupsView } from "#views/standups.tsx";
import type { StandupEntry } from "@minibot/protocol/api";
import { MeetingsView } from "#views/meetings.tsx";
import { TimeLogsView } from "#views/time-logs.tsx";
import type { TimeLog } from "@minibot/protocol/api";
import { LibraryView, LibraryResults } from "#views/library.tsx";
import { TeamMemoryView } from "#views/settings/memory.tsx";
import { TeamSkillsView, SkillDetailView, SkillFileView } from "#views/settings/skills.tsx";
import { BotChatView } from "#views/bot/chat.tsx";
import { BotDetailsView } from "#views/bot/details.tsx";
import { GoalsView } from "#views/goals.tsx";
import type { Goal } from "@minibot/protocol/api";
import { TriggersView } from "#views/triggers.tsx";
import { BotRoutinesView } from "#views/bot/routines.tsx";
import { BotSettingsView } from "#views/bot/settings.tsx";
import { GroupChatView } from "#views/chat/group-chat.tsx";
import {
  DesignDeviceApprovals,
  DesignDevices,
  useDesignDeviceMessages,
  useDesignDeviceRoutines,
  useDesignDeviceVariant,
  useDesignTaskDevices,
} from "./devices.tsx";
import { TaskBoardView } from "#views/taskBoard.tsx";
import type { KanbanTodo, Bot, ChatImpact, FileRef, Owner, Skill } from "@minibot/protocol/api";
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

function DesignOncall() {
  const { members, meId } = useDesign();
  const other = members.find((m) => m.id !== meId)!.id;
  const today = "2026-12-28";
  const [shifts, setShifts] = useState<OncallShift[]>([
    {
      id: crypto.randomUUID(),
      memberId: other,
      start: "2026-12-27",
      end: "2026-12-27",
      note: "发布已经完成，今天请留意用户反馈。",
    },
    { id: crypto.randomUUID(), memberId: meId, start: today, end: today, note: "" },
    { id: crypto.randomUUID(), memberId: other, start: "2026-12-29", end: "2026-12-31", note: "" },
  ]);
  return (
    <OncallView
      members={members}
      me={meId}
      roster={{ today, timezone: "Asia/Shanghai", shifts }}
      onChange={async (change) => {
        if (change.kind === "schedule") {
          const { start, end, memberId } = change;
          setShifts(
            [...shifts, { id: crypto.randomUUID(), start, end, memberId, note: "" }].toSorted(
              (a, b) => a.start.localeCompare(b.start),
            ),
          );
        } else if (change.kind === "cancel") setShifts(shifts.filter((s) => s.id !== change.id));
        else
          setShifts(
            shifts.map((s) =>
              s.id !== change.id
                ? s
                : change.kind === "note"
                  ? { ...s, note: change.note }
                  : { ...s, memberId: change.memberId },
            ),
          );
      }}
    />
  );
}

function useDir(): ConversationDirectory {
  const s = useDesign();
  const devices = useDesignTaskDevices();
  const meId = useDesignDeviceVariant() === "viewer" ? "li" : s.meId;
  return useMemo(
    () => ({
      meId,
      devices,
      onReact: actions.react.bind(null, meId),
      createChatTaskTodos: actions.createChatTaskTodos,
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
    [meId, devices, s.bots, s.members, s.machines, s.providers, s.defaultModel],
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

function DesignNudges() {
  const s = useDesign();
  const [items, setItems] = useState<Nudge[]>(() => [
    {
      id: "review",
      recipientId: s.meId,
      senderId: "li",
      note: "请确认读书会的场地和人数。",
      remindAt: Date.now() - 600000,
      handledAt: null,
      source: null,
    },
    {
      id: "draft",
      senderId: s.meId,
      recipientId: "li",
      note: "请把报名表发到群里。",
      remindAt: Date.now() + 3600000,
      handledAt: null,
      source: null,
    },
  ]);
  return (
    <NudgesView
      me={s.meId}
      members={s.members}
      items={items}
      onCreate={async ({ messageId, recipientId, remindAt, note }) => {
        const message = s.messages.find((m) => m.id === messageId);
        const source = message
          ? {
              messageId: message.id,
              chatId: message.chatId,
              botId: s.bots.find((b) => b.chatId === message.chatId)?.id ?? null,
            }
          : null;
        setItems((old) => [
          {
            id: crypto.randomUUID(),
            senderId: s.meId,
            recipientId,
            remindAt,
            note,
            source,
            handledAt: null,
          },
          ...old,
        ]);
      }}
      onFinish={async (id, action) =>
        setItems((old) =>
          action === "cancel"
            ? old.filter((n) => n.id !== id)
            : old.map((n) => (n.id === id ? { ...n, handledAt: Date.now() } : n)),
        )
      }
    />
  );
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
  const [replies, setReplies] = useState([
    {
      id: "issue",
      title: "提交问题",
      category: "协作",
      body: "请附上版本号、复现步骤和预期结果。",
    },
  ]);
  const sidebarState = useDesignSidebar();
  const viewer = useDesignDeviceVariant() === "viewer";
  const me = s.members.find((m) => m.id === (viewer ? "li" : s.meId))!;
  const [marks, setMarks] = useState<SavedItem[]>([]);
  const sidebar = (
    <Sidebar
      bots={s.bots}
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
      <ReplyProvider
        items={replies}
        save={async (body, id) =>
          setReplies((list) => [
            ...list.filter((r) => r.id !== id),
            { ...body, id: id ?? crypto.randomUUID() },
          ])
        }
        remove={async (id) => setReplies((list) => list.filter((r) => r.id !== id))}
      >
        <FileTextProvider value={renderDesignFileText}>
          <ChatSession
            memberId={`design.${me.id}`}
            key={me.id}
            chats={s.chats}
            bots={s.bots}
            upload={designUpload}
            onNewBot={() => setNewBot(true)}
          >
            <Shell sidebar={sidebar}>
              <MarksContext.Provider
                value={{
                  items: marks,
                  member: me.id,
                  loading: false,
                  retry: () => undefined,
                  save: async (input) => {
                    const key = JSON.stringify(input.target);
                    setMarks((old) => [
                      {
                        ...input,
                        ownerId: me.id,
                        owner: me.name,
                        id: key,
                        source: "设计稿",
                        title: input.target.id,
                        done: false,
                        createdAt: Date.now(),
                      },
                      ...old.filter((i) => i.id !== key),
                    ]);
                  },
                  change: async (id, done) =>
                    setMarks((old) =>
                      done === undefined
                        ? old.filter((i) => i.id !== id)
                        : old.map((i) => (i.id === id ? { ...i, done } : i)),
                    ),
                }}
              >
                <DesignDeviceApprovals>{children}</DesignDeviceApprovals>
              </MarksContext.Provider>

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
                bots={{ data: s.bots }}
                onCreate={async (body) => navigate(to.chat(await actions.createChat(body)))}
              />
            </Shell>
          </ChatSession>
        </FileTextProvider>
      </ReplyProvider>
    </BotLooksProvider>
  );
}

// 设备和成果示例由页面临时生成，回应按消息编号单独保存。
function designReactions(messages: Message[], s: ReturnType<typeof useDesign>) {
  return messages.map((m) => {
    const reactions = s.reactions.get(m.id);
    return reactions ? { ...m, reactions } : m;
  });
}

function DesignBot({ tab }: { tab: BotTab }) {
  const s = useDesign();
  const dir = useDir();
  const candidates = useCandidates();
  const now = useNow(false);
  const navigate = useNavigate();
  const history = useDesignImHistory(now);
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
      exportAction={
        <ChatExportDialog title={bot.name}>
          <ExportPreview title={bot.name} messages={messages} dir={dir} />
        </ChatExportDialog>
      }
      search={<DesignSearch chatId={bot.chatId} botHeader />}
      key={bot.id}
      bot={bot}
      active={tab}
      chat={
        <>
          <BotChatView
            bot={bot}
            candidates={candidates}
            running={messages.some((m) => m.run?.status === "running")}
            messages={designReactions(messages, s)}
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
          key={bot.id}
          onSaveMemory={async (memory) => actions.saveMemory(bot.id, memory)}
          bot={bot}
          machine={machine}
          now={now}
          skills={{ list: DESIGN_SKILLS.list.filter((skill) => ownedBy(bot.id, skill.owner)) }}
          connections={{ list: DESIGN_CONNECTIONS.filter((c) => ownedBy(bot.id, c.owner)) }}
        />
      )}
      {tab === "routines" && (
        <BotRoutinesView
          bot={bot}
          routines={routines}
          mentions={mentions}
          now={now}
          chatName={(chatId) => {
            const chat = s.chats.find((c) => c.id === chatId);
            return chat?.kind === "group" ? `群聊 # ${chat.name}` : "自己的对话";
          }}
          onToggle={actions.setRoutineEnabled}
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

function DesignSearch({ chatId, botHeader }: { chatId: string; botHeader?: boolean }) {
  const s = useDesign();
  const [q, setQ] = useState("");
  return (
    <ConversationSearchBar
      botHeader={botHeader}
      onQuery={setQ}
      items={designMatches(s.messages, q, chatId)}
      members={s.members}
      bots={s.bots}
    />
  );
}

function DesignChat() {
  const s = useDesign();
  const dir = useDir();
  const candidates = useCandidates();
  const now = useNow(false);
  const navigate = useNavigate();
  const { chatId } = useParams();
  const deviceMessages = useDesignDeviceMessages(chatId);
  // 确认弹窗打开时算一次要删掉什么，和正式页面打开时才向 server 要一样。
  const [impact, setImpact] = useState<ChatImpact>();
  const chat = s.chats.find((c) => c.id === chatId);
  if (chat?.kind !== "group") return <NotFound what="群聊" />;
  const messages = [...s.messages.filter((m) => m.chatId === chat.id), ...deviceMessages];
  return (
    <GroupChatView
      exportAction={
        <ChatExportDialog title={chat.name}>
          <ExportPreview title={chat.name} messages={messages} dir={dir} />
        </ChatExportDialog>
      }
      search={<DesignSearch chatId={chat.id} />}
      key={chat.id}
      chat={chat}
      bots={{ data: s.bots }}
      messages={designReactions(messages, s)}
      dir={dir}
      now={now}
      candidates={candidates}
      onSend={(text, _files, replyTo) => actions.send(chat.id, text, replyTo)}
      onSave={(body) => actions.updateChat(chat.id, body)}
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

function DesignCalendar() {
  const s = useDesign();
  const [records, setRecords] = useState<CalendarRecord[]>([]);
  return (
    <CalendarView
      members={s.members}
      bots={s.bots}
      records={records}
      routines={s.routines}
      onSave={async (input) => {
        const item =
          "id" in input
            ? { ...records.find((r) => r.id === input.id)!, done: input.done }
            : { ...input, id: crypto.randomUUID(), done: false };
        setRecords((old) => [...old.filter((r) => r.id !== item.id), item]);
        return item;
      }}
    />
  );
}

function DesignBookmarks() {
  const [items, setItems] = useState<Bookmark[]>([
    {
      id: "repo",
      title: "项目仓库",
      url: "https://github.com/linghedev/minibot",
      category: "开发",
      description: "提需求、查版本和看代码",
      source: null,
    },
    {
      id: "guide",
      title: "部署手册",
      url: "https://github.com/linghedev/minibot/blob/main/docs/deploy.md",
      category: "文档",
      description: "新成员搭建本地环境时用",
      source: null,
    },
  ]);
  return (
    <BookmarksView
      items={items}
      onSave={async (body, id) => {
        const row = { ...body, id: id ?? crypto.randomUUID(), source: null };
        setItems(id ? items.map((item) => (item.id === id ? row : item)) : [row, ...items]);
      }}
      onRemove={async (id) => setItems(items.filter((item) => item.id !== id))}
    />
  );
}

function DesignGlossary() {
  const [terms, setTerms] = useState<Term[]>([
    {
      id: "demo",
      name: "北斗",
      category: "产品",
      definition: "团队的发布平台。",
      aliases: ["BD"],
      avoided: ["旧控制台"],
    },
  ]);
  return (
    <GlossaryView
      terms={terms}
      save={async (body, id) =>
        setTerms((last) => [...last.filter((t) => t.id !== id), { ...body, id: id ?? randomId() }])
      }
      remove={async (id) => setTerms((last) => last.filter((t) => t.id !== id))}
    />
  );
}

function DesignRoles() {
  const s = useDesign();
  const editor = s.members.find((m) => m.id === s.meId)!.name;
  const [entries, setEntries] = useState<TeamRole[]>(() => [
    ...s.members.map(({ id, name }, i) => ({
      id,
      name,
      kind: "member" as const,
      role:
        i === 0
          ? {
              owns: "版本发布",
              skills: "更新日志",
              avoid: "竞品整理",
              editor,
              updatedAt: Date.now(),
            }
          : null,
    })),
    ...s.bots.map(({ id, name }, i) => ({
      id,
      name,
      kind: "bot" as const,
      role:
        i === 0
          ? {
              owns: "竞品整理",
              skills: "行业研究",
              avoid: "版本发布",
              editor,
              updatedAt: Date.now(),
            }
          : null,
    })),
  ]);
  const [pending, setPending] = useState<RoleHandoff[]>([]);
  return (
    <RolesView
      entries={entries}
      pending={pending}
      save={async (entry, body) =>
        setEntries(
          entries.map((item) =>
            item === entry ? { ...entry, role: { ...body, editor, updatedAt: Date.now() } } : item,
          ),
        )
      }
      assign={async (body) =>
        setPending([{ ...body, id: crypto.randomUUID(), sender: editor }, ...pending])
      }
      finish={async (id) => setPending(pending.filter((item) => item.id !== id))}
    />
  );
}

function DesignArtifacts() {
  const s = useDesign();
  const now = useNow(false);
  const [projects, save] = useState<Record<string, string>>({});
  return (
    <ArtifactsView
      items={designDeliverables(now).map((d) => ({
        key: d.id.padStart(64, "0"),
        project: projects[d.id.padStart(64, "0")] ?? "",
        versions: [
          {
            id: d.file.id,
            title: d.file.name,
            createdAt: d.createdAt,
            botId: d.botId,
            botName: d.botName,
            initiator: "小李",
            source: null,
            content: { kind: "file", file: d.file },
          },
        ],
      }))}
      bots={s.bots}
      onSave={async (body) => save({ ...projects, [body.key]: body.project })}
      onSend={async () => {
        throw new Error("设计稿不发送消息");
      }}
      onDownload={async () => undefined}
      renderBody={(v, show) => show({ text: designFileText(v.id) ?? "" })}
    />
  );
}
function DesignBoard() {
  const { bots } = useDesign();
  const [tasks, setTasks] = useState<BoardTask[]>([]);
  return (
    <BoardView
      bots={bots}
      tasks={tasks}
      saved={[]}
      start={async ({ goal, definition }) => {
        const id = crypto.randomUUID();
        const task: BoardTask = {
          id,
          chatId: id,
          title: definition.name,
          goal,
          direct: false,
          createdAt: Date.now(),
          status: "running",
          nodes: definition.steps.map((step) => ({
            ...step,
            status: step.dependsOn.length ? "queued" : "running",
            outputs: [],
          })),
        };
        setTasks([task, ...tasks]);
        return id;
      }}
    />
  );
}

function DesignBugs() {
  const { members } = useDesign();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [bugs, setBugs] = useState<Bug[]>([
    {
      id: "sample",
      title: "导出报表后日期少一天",
      steps: "选择本周，导出 CSV 后核对最后一行。",
      severity: "高",
      status: "修复中",
      revision: 1,
      ownerId: members[0]?.id ?? null,
      updatedAt: Date.parse("2026-12-28"),
      source: null,
    },
  ]);
  return (
    <BugsView
      members={members}
      bugs={bugs}
      draft={state}
      onClear={() => void navigate(to.bugs, { replace: true })}
      onSave={async (change) => {
        const updatedAt = Date.now();
        if ("id" in change)
          setBugs((rows) =>
            rows.map((b) =>
              b.id === change.id
                ? { ...b, ...change.body, revision: b.revision + 1, updatedAt }
                : b,
            ),
          );
        else
          setBugs((rows) => [
            {
              ...change.body,
              id: crypto.randomUUID(),
              updatedAt,
              status: "待处理",
              revision: 1,
              source: null,
            },
            ...rows,
          ]);
      }}
    />
  );
}

function DesignReleases() {
  const now = useNow(false);
  const location = useLocation();
  const source = { kind: "文档" as const, id: "launch", label: "知识库上线进度" };
  const sample: Release = {
    id: "4a22bb1e-c4f0-45aa-beaf-2c313962c7a7",
    version: 1,
    title: "知识库开放试用",
    author: "小满",
    createdAt: now,
    items: [
      {
        id: "aca91d94-c243-4bae-94ad-18d969fd4f42",
        section: "新增",
        text: "支持从扫描件中检索内容",
        source,
      },
    ],
  };
  const [history, setHistory] = useState([sample]);
  return (
    <ReleasesView
      key={location.key}
      history={history}
      sources={[source]}
      generate={async () => ({ items: sample.items, truncated: false })}
      publish={async (body) => {
        const saved = {
          ...body,
          id: body.base?.id ?? randomId(),
          version: (body.base?.version ?? 0) + 1,
          author: "小满",
          createdAt: Date.now(),
        };
        setHistory([saved, ...history]);
        return saved;
      }}
    />
  );
}
function DesignRequests() {
  const [items, setItems] = useState<PoolRequest[]>([
    {
      id: "demo",
      version: 1,
      title: "导出客户反馈",
      description: "按月份导出表格",
      source: "客户访谈",
      proposer: "小林",
      priority: "高",
      status: "待评估",
      reason: "",
      followUp: "",
      origin: null,
    },
  ]);
  return (
    <RequestsView
      items={items}
      create={async (body) =>
        setItems([
          {
            ...body,
            id: crypto.randomUUID(),
            version: 1,
            status: "待评估",
            reason: "",
            followUp: "",
            origin: null,
          },
          ...items,
        ])
      }
      update={async (id, body) =>
        setItems(items.map((item) => (item.id === id ? { ...item, ...body } : item)))
      }
    />
  );
}

function DesignSprints() {
  const s = useDesign();
  const [members] = useState(() => s.members.map((m) => ({ ...m, id: crypto.randomUUID() })));
  const [plans, setPlans] = useState<Sprint[]>([]);
  return (
    <SprintsView
      plans={plans}
      members={members}
      timezone={s.timezone}
      create={async (input) => {
        const id = crypto.randomUUID();
        setPlans((prev) =>
          [{ ...input, id, items: [] }, ...prev].toSorted((a, b) => b.start.localeCompare(a.start)),
        );
        return { id };
      }}
      add={async (input) => {
        const id = crypto.randomUUID();
        setPlans((prev) =>
          prev.map((p) =>
            p.id === input.sprintId
              ? { ...p, items: [...p.items, { ...input, id, status: "todo" }] }
              : p,
          ),
        );
      }}
      update={async ({ id, status }) =>
        setPlans((prev) =>
          prev.map((p) => ({
            ...p,
            items: p.items.map((i) => (i.id === id ? { ...i, status } : i)),
          })),
        )
      }
    />
  );
}

function DesignStandups() {
  const { meId, members } = useDesign();
  const [currentDay] = useState(() =>
    new Intl.DateTimeFormat("sv-SE", { timeZone: "Asia/Shanghai" }).format(new Date()),
  );
  const [date, setDate] = useState<string>();
  const day = date ?? currentDay;
  const [mine, setMine] = useState<StandupEntry>();
  const other = members.find((m) => m.id !== meId)!;
  const entries: StandupEntry[] =
    day === currentDay
      ? [
          {
            name: other.name,
            memberId: other.id,
            yesterday: "补齐安装文档",
            today: "验证新手引导",
            blockers: "需要一台 Windows 电脑测试",
          },
          ...(mine ? [mine] : []),
        ]
      : [];
  return (
    <StandupsView
      key={day}
      data={{ day, currentDay, timezone: "Asia/Shanghai", entries }}
      meId={meId}
      members={members}
      onDay={setDate}
      onSave={async (body) =>
        setMine({ ...body, memberId: meId, name: members.find((m) => m.id === meId)!.name })
      }
    />
  );
}

function DesignTimeLogs() {
  const s = useDesign();
  const me = s.members.find((m) => m.id === s.meId)!;
  const [logs, setLogs] = useState<TimeLog[]>([
    {
      memberId: me.id,
      memberName: me.name,
      id: "sample",
      date: "2026-12-28",
      item: "发布准备",
      minutes: 90,
      note: "整理版本说明",
    },
  ]);
  return (
    <TimeLogsView
      meId={me.id}
      logs={logs}
      onWrite={async ({ id, body }) => {
        setLogs((rows) => {
          const rest = rows.filter((row) => row.id !== id);
          return body
            ? [
                { ...body, id: id ?? crypto.randomUUID(), memberId: me.id, memberName: me.name },
                ...rest,
              ].toSorted((a, b) => b.date.localeCompare(a.date))
            : rest;
        });
      }}
    />
  );
}

function DesignTaskBoard() {
  const s = useDesign();
  const [kanbanTodos, set] = useState<KanbanTodo[]>(() => [
    {
      id: "release",
      title: "确认发布范围",
      description: "和维护者核对本周合入的改动",
      status: "open",
      project: "版本发布",
      due: "2026-12-01",
      owner: { kind: "member", id: s.meId },
      sourceId: s.chats[0]?.id ?? null,
      resultBotId: null,
      messageId: null,
    },
    {
      id: "notes",
      title: "整理更新日志",
      description: "补上升级步骤",
      status: "doing",
      project: "版本发布",
      due: null,
      owner: { kind: "bot", id: s.bots[0]!.id },
      sourceId: null,
      resultBotId: null,
      messageId: null,
    },
    {
      id: "guide",
      title: "同步安装指南",
      description: "",
      status: "done",
      project: "文档",
      due: null,
      owner: null,
      sourceId: null,
      resultBotId: null,
      messageId: null,
    },
  ]);
  function update(id: string, fields: Partial<KanbanTodo>) {
    set((list) => list.map((t) => (t.id === id ? { ...t, ...fields } : t)));
  }
  return (
    <TaskBoardView
      kanbanTodos={kanbanTodos}
      bots={s.bots}
      members={s.members}
      chats={s.chats}
      timezone={s.timezone}
      save={async ({ id, body }) => {
        if (id) update(id, body);
        else
          set((list) => [
            { ...body, id: crypto.randomUUID(), messageId: null, resultBotId: null },
            ...list,
          ]);
      }}
      move={async ({ id, status }) => update(id, { status })}
      send={async ({ id, botId }) =>
        update(id, { owner: { kind: "bot", id: botId }, status: "doing" })
      }
    />
  );
}

function DesignTodos() {
  const { members } = useDesign();
  const [todos, setTodos] = useState<TeamTodo[]>([
    {
      id: "release",
      title: "发布新版本",
      subtasks: [
        { id: "notes", title: "整理更新说明", assigneeId: members[0]!.id, done: true },
        { id: "verify", title: "验证安装步骤", assigneeId: members[1]?.id ?? null, done: false },
      ],
    },
  ]);
  return (
    <TodosView
      todos={todos}
      members={members}
      actions={{
        async create(title) {
          const id = crypto.randomUUID();
          setTodos((old) => [{ id, title, subtasks: [] }, ...old]);
          return { id };
        },
        async add(id, body) {
          const task = { id: crypto.randomUUID(), ...body, done: false };
          setTodos((old) =>
            old.map((t) => (t.id === id ? { ...t, subtasks: [...t.subtasks, task] } : t)),
          );
        },
        async edit(id, patch) {
          setTodos((old) =>
            old.map((t) => ({
              ...t,
              subtasks: t.subtasks.map((task) =>
                task.id === id
                  ? {
                      ...task,
                      title: patch.title ?? task.title,
                      done: patch.done ?? task.done,
                      assigneeId:
                        patch.assigneeId === undefined ? task.assigneeId : patch.assigneeId,
                    }
                  : task,
              ),
            })),
          );
        },
        async remove(id) {
          setTodos((old) =>
            old.map((t) => ({ ...t, subtasks: t.subtasks.filter((task) => task.id !== id) })),
          );
        },
      }}
    />
  );
}

// 两个入口共用交付记录和删除状态，附件只出现在对话里。
function DesignSkillLibrary() {
  const { bots } = useDesign();
  const [skills, set] = useState(teamSkillExamples);
  return (
    <SkillLibraryView
      skills={skills}
      bots={bots}
      onSave={async (body, id) => {
        const key = id ?? crypto.randomUUID();
        set([{ ...body, id: key, history: [] }, ...skills.filter((s) => s.id !== key)]);
        return key;
      }}
      onRun={async () => {
        throw new Error("请在团队站点运行技能");
      }}
    />
  );
}

function DesignBlockers() {
  const s = useDesign();
  const [items, setItems] = useState<Blocker[]>(() => [
    {
      id: "demo",
      ownerId: s.meId,
      problem: "支付沙箱还没有开通退款权限",
      impact: "退款流程无法联调",
      createdAt: Date.now() - 5400000,
      resolvedAt: null,
      result: null,
      source: null,
    },
  ]);
  return (
    <BlockersView
      items={items}
      members={s.members}
      meId={s.meId}
      create={async (body) =>
        setItems([
          {
            ...body,
            id: crypto.randomUUID(),
            createdAt: Date.now(),
            resolvedAt: null,
            result: null,
            source: null,
          },
          ...items,
        ])
      }
      resolve={async ({ id, result }) =>
        setItems(
          items.map((item) =>
            item.id === id ? { ...item, resolvedAt: Date.now(), result } : item,
          ),
        )
      }
    />
  );
}

function DesignChatTaskTodos() {
  const s = useDesign();
  return (
    <ChatTaskTodosView
      items={s.chatTaskTodos}
      members={s.members}
      bots={s.bots}
      change={actions.changeChatTaskTodo}
    />
  );
}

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

function LoginDialog() {
  const s = useDesign();
  return (
    <ModelLoginDialog
      provider={s.providers.find((p) => p.id === s.login?.providerId)}
      step={s.login?.step}
      onAnswer={actions.answer}
      onRetry={actions.retryLogin}
      onClose={actions.closeLogin}
    />
  );
}

function DesignSettings({ section }: { section: SettingsSection }) {
  const s = useDesign();
  const navigate = useNavigate();
  const now = useNow(false);
  const [updatedAt, setUpdatedAt] = useState(Date.now);
  const [web, setWeb] = useState(defaultWebSettings);
  return (
    <SettingsView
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
          login: {
            provider: s.providers.find((p) => p.id === s.login?.providerId),
            step: s.login?.step,
            start: actions.connect,
            answer: actions.answer,
            retry: actions.retryLogin,
            close: actions.closeLogin,
          },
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
      onAvailability={actions.updateAvailability}
      onRemove={actions.removeMember}
    />
  );
}

function DesignSetup() {
  const s = useDesign();
  const navigate = useNavigate();
  const [step, setStep] = useState<0 | 1 | 2>(0);
  return (
    <>
      <SetupView
        step={step}
        hostBotId={PLACEHOLDER_BOT_ID}
        providers={s.providers}
        defaultModel={s.defaultModel}
        onCreateAccount={() => setStep(1)}
        onConnect={actions.connect}
        onNext={() => setStep(2)}
        onDefaultModel={actions.setDefaultModel}
        onFinish={() => navigate(to.bot("bot-host-35"))}
      />
      <LoginDialog />
    </>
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

function DesignAnnouncements() {
  const { members, meId } = useDesign();
  const [posts, setPosts] = useState<Announcement[]>(() => [
    {
      id: "demo",
      title: "周五发布前请更新变更记录",
      body: "请在周四下班前补齐本周合并的功能和修复，周五上午一起核对。",
      author: members.find((m) => m.id !== meId)?.name ?? "小周",
      createdAt: Date.now(),
      updatedAt: null,
      deadline: null,
      pinned: true,
      archived: false,
      read: false,
      receipts: null,
      version: 1,
    },
  ]);
  return (
    <AnnouncementsView
      posts={posts}
      onRead={async (post) =>
        setPosts(posts.map((p) => (p.id === post.id ? { ...p, read: true } : p)))
      }
      onArchive={async (id) =>
        setPosts(posts.map((p) => (p.id === id ? { ...p, archived: true } : p)))
      }
      onSave={async (draft, id) => {
        const next: Announcement[] = id
          ? posts.map((p) => (p.id === id ? { ...p, ...draft, updatedAt: Date.now() } : p))
          : [
              {
                ...draft,
                id: crypto.randomUUID(),
                createdAt: Date.now(),
                updatedAt: null,
                author: members.find((m) => m.id === meId)!.name,
                read: true,
                receipts: members.filter((m) => m.id !== meId).map((m) => ({ ...m, read: false })),
                archived: false,
                version: 1,
              },
              ...posts,
            ];
        setPosts(
          next.toSorted((a, b) => Number(b.pinned) - Number(a.pinned) || b.createdAt - a.createdAt),
        );
      }}
    />
  );
}

function DesignGoals() {
  const { members, meId } = useDesign();
  const [goals, setGoals] = useState<Goal[]>([
    {
      id: "demo",
      ownerId: meId,
      creatorId: meId,
      name: "让新成员能独立部署项目",
      description: "跟进首次部署体验",
      deadline: "2026-12-01",
      version: 1,
      results: [
        { name: "独立部署人数", current: 3, target: 5 },
        { name: "发布部署示例", current: 2, target: 2 },
      ],
    },
  ]);
  return (
    <GoalsView
      goals={goals}
      members={members}
      me={meId}
      save={async (body, goal) => {
        const next = { ...body, id: goal?.id ?? crypto.randomUUID(), creatorId: meId, version: 1 };
        setGoals((old) => [next, ...old.filter((g) => g.id !== next.id)]);
      }}
      remove={async (id) => setGoals((old) => old.filter((g) => g.id !== id))}
    />
  );
}
function DesignApprovals() {
  const s = useDesign();
  const [items, setItems] = useState<TeamApproval[]>(() => [
    {
      id: "sample",
      title: "发布新版安装指南",
      description: "已补充本地部署步骤，请确认后发布。",
      requesterId: s.members.find((m) => m.id !== s.meId)!.id,
      approverId: s.meId,
      createdAt: Date.now(),
      status: "pending",
      opinion: "",
    },
  ]);
  return (
    <ApprovalsView
      me={s.meId}
      members={s.members}
      items={items}
      onCreate={async (body) =>
        setItems((old) => [
          {
            id: crypto.randomUUID(),
            title: body.title,
            description: body.description,
            requesterId: s.meId,
            approverId: body.approverId,
            status: "pending",
            opinion: "",
            createdAt: Date.now(),
          },
          ...old,
        ])
      }
      onDecide={async (id, body) =>
        setItems((old) =>
          old.map((item) => (item.id === id ? { ...item, ...body, decidedAt: Date.now() } : item)),
        )
      }
    />
  );
}

function DesignBlueprints() {
  const s = useDesign();
  const navigate = useNavigate();
  const template = blueprintSchema.parse({
    version: 1,
    kind: "team",
    name: "团队日常助理组",
    description: "整理会议决定、待办和日程冲突。",
    lead: "日程管家",
    bots: [
      { name: "日程管家", prompt: "协调团队优先级和日程。" },
      { name: "会议记录员", prompt: "整理已确认的决定和行动项。" },
    ],
  });
  return (
    <BlueprintsView
      bots={s.bots}
      chats={s.chats}
      catalog={[template]}
      onPreview={async (blueprint) => ({ blueprint, warnings: [], schedules: {} })}
      onExport={async (kind, id) => {
        const group = s.chats.find((c) => c.id === id);
        const members = s.bots.filter((b) =>
          group?.kind === "group" ? (group.memberBotIds?.includes(b.id) ?? true) : b.id === id,
        );
        return blueprintSchema.parse({
          version: 1,
          kind,
          name: group?.kind === "group" ? group.name : members[0]?.name,
          bots: members,
          lead:
            group?.kind === "group"
              ? members.find((b) => b.id === group.leadBotId)?.name
              : undefined,
        });
      }}
      onCreate={async (b, context) => {
        const ids = b.bots.map((r) =>
          actions.createBot({
            name: r.name,
            model: r.model,
            avatar: r.avatar ?? botLook(r.name),
            prompt: r.prompt + "\n" + context,
          }),
        );
        if (b.kind === "team") {
          const id = await actions.createChat({
            name: b.name,
            memberBotIds: ids,
            leadBotId: ids[b.bots.findIndex((r) => r.name === b.lead)],
          });
          await navigate(to.chat(id));
        } else await navigate(to.bot(ids[0]!));
      }}
    />
  );
}

function DesignTriggers() {
  const s = useDesign();
  const [rows, setRows] = useState(s.routines);
  const [active, select] = useState("r-signup");
  return (
    <TriggersView
      bots={s.bots}
      chats={s.chats}
      routines={rows}
      active={active}
      select={select}
      history={
        active === "r-signup"
          ? [
              {
                id: "signup",
                createdAt: rows.find((r) => r.id === active)?.lastAt ?? 0,
                request: { method: "POST", query: [], body: '{"registered":42,"capacity":50}' },
                status: "succeeded",
                reply: "已报名 42 人，还剩 8 个名额。",
                replayOf: null,
              },
            ]
          : []
      }
      save={async (body) => {
        const row =
          "botId" in body
            ? {
                id: crypto.randomUUID(),
                name: body.name,
                instruction: body.instruction,
                botId: body.botId,
                chatId: s.bots.find((b) => b.id === body.botId)!.chatId,
                enabled: true,
                count: 0,
                webhook: undefined,
              }
            : rows.find((r) => r.id === ("id" in body ? body.id : body.routineId))!;
        const updated = {
          ...row,
          filter: body.filter,
          webhook: row.webhook ?? "https://example.org/hook/" + row.id,
        };
        setRows([updated, ...rows.filter((r) => r.id !== row.id)]);
        return updated;
      }}
      replay={async () => {
        actions.triggerRoutine(active);
        return { fireId: crypto.randomUUID() };
      }}
    />
  );
}

function DesignAgendas() {
  const { members } = useDesign();
  const [agendas, set] = useState<Agenda[]>(() => [
    {
      id: "release",
      title: "版本发布讨论",
      startsAt: Date.now(),
      participants: members.slice(0, 3),
      closed: false,
      items: [
        {
          id: "scope",
          title: "确认本次发布范围",
          description: "哪些改动需要等到下个版本？",
          minutes: 15,
          status: "pending",
        },
      ],
    },
  ]);
  return (
    <AgendasView
      agendas={agendas}
      members={members}
      onCreate={async (body) => {
        const agenda = {
          id: crypto.randomUUID(),
          title: body.title,
          startsAt: body.startsAt,
          participants: members.filter((m) => body.memberIds.includes(m.id)),
          closed: false,
          items: [],
        };
        set([...agendas, agenda]);
        return agenda;
      }}
      onChange={async (id, change) => {
        set(
          agendas.map((a) =>
            a.id === id ? (changeAgenda(a, change, () => crypto.randomUUID()) ?? a) : a,
          ),
        );
      }}
    />
  );
}

function DesignWeekly() {
  const navigate = useNavigate();
  const { reportId } = useParams();
  const [reports, setReports] = useState<WeeklyReport[]>([]);
  const report = reports.find((r) => r.id === reportId);
  if (report) return <ReportView report={report} />;
  return (
    <WeeklyView
      timezone="Asia/Shanghai"
      history={reports}
      generate={async (start) => ({
        start,
        items: [
          { section: "本周完成", text: "已发布安装指南" },
          { section: "本周决策", text: "决定每周三合并翻译" },
          { section: "进行中与逾期", text: "移动端验收进行中" },
          { section: "下周跟进", text: "收集首次安装的反馈" },
        ],
      })}
      save={async (draft) => {
        const saved = { ...draft, id: randomId(), author: "小林", createdAt: Date.now() };
        setReports([saved, ...reports]);
        await navigate(to.report(saved.id));
      }}
    />
  );
}

const page = (element: ReactNode) => <DesignShell>{element}</DesignShell>;

/** 设计稿的入口组件，由 routes.tsx 挂在 `/design/*`。 */
export default function DesignApp() {
  const [snippets, setSnippets] = useState<Snippet[]>([
    {
      id: "git",
      title: "查看最近的提交",
      language: "Shell",
      content: "git log -5 --oneline",
      description: "检查准备发布的改动",
      source: null,
    },
  ]);
  return (
    <PathBaseProvider value={BASE}>
      <SnippetSaveProvider
        value={async ({ body, id }) => {
          const next = { ...body, id: id ?? crypto.randomUUID(), source: null };
          setSnippets((old) => [next, ...old.filter((s) => s.id !== id)]);
        }}
      >
        <Routes>
          <Route path="announcements" element={page(<DesignAnnouncements />)} />
          <Route path="goals" element={page(<DesignGoals />)} />
          <Route path="blueprints" element={page(<DesignBlueprints />)} />
          <Route path="triggers" element={page(<DesignTriggers />)} />
          <Route path="milestones" element={page(<DesignMilestones />)} />
          <Route path="oncall" element={page(<DesignOncall />)} />
          <Route path="retros/:retroId?" element={page(<DesignRetros />)} />
          <Route path="nudges" element={page(<DesignNudges />)} />
          <Route path="agendas" element={page(<DesignAgendas />)} />
          <Route path="knowledge" element={page(<DesignKnowledge />)} />
          <Route path="calendar" element={page(<DesignCalendar />)} />
          <Route path="bookmarks" element={page(<DesignBookmarks />)} />
          <Route path="glossary" element={page(<DesignGlossary />)} />
          <Route path="roles" element={page(<DesignRoles />)} />
          <Route path="team-skills" element={page(<DesignSkillLibrary />)} />
          <Route path="approvals" element={page(<DesignApprovals />)} />
          <Route path="saved" element={page(<SavedView />)} />
          <Route path="chat-todos" element={page(<DesignChatTaskTodos />)} />
          <Route path="todo-board" element={page(<DesignTaskBoard />)} />
          <Route path="todos" element={page(<DesignTodos />)} />
          <Route
            path="decisions"
            element={page(<DecisionList records={[]} onReplace={async () => {}} />)}
          />
          <Route path="artifacts" element={page(<DesignArtifacts />)} />
          <Route path="tables" element={page(<DesignTables />)} />
          <Route path="board" element={page(<DesignBoard />)} />
          <Route path="drafts" element={page(<DesignDrafts />)} />
          <Route path="blockers" element={page(<DesignBlockers />)} />
          <Route path="bugs" element={page(<DesignBugs />)} />
          <Route path="incidents" element={page(<DesignIncidents />)} />
          <Route
            path="release-checks"
            element={page(
              <ReleaseChecksView
                lists={[
                  {
                    id: "preview",
                    title: "miniBot 0.3",
                    date: "2027-01-08",
                    revision: 1,
                    finishedAt: null,
                    items: [
                      {
                        id: "notes",
                        title: "编写变更说明",
                        required: true,
                        note: "已补充升级步骤",
                        checked: { name: "小林", id: "lin", at: 1798407000000 },
                      },
                      {
                        id: "test",
                        title: "确认测试通过",
                        required: true,
                        note: "",
                        checked: null,
                      },
                    ],
                  },
                ]}
              />,
            )}
          />
          <Route path="releases/:releaseId?" element={page(<DesignReleases />)} />
          <Route path="requests" element={page(<DesignRequests />)} />
          <Route path="sprints" element={page(<DesignSprints />)} />
          <Route path="standups" element={page(<DesignStandups />)} />
          <Route
            path="meetings"
            element={page(
              <MeetingsView
                history={[]}
                onCreate={async () => {
                  throw new Error("请在团队页面整理会议记录");
                }}
              />,
            )}
          />
          <Route path="time-logs" element={page(<DesignTimeLogs />)} />
          <Route path="weekly/:reportId?" element={page(<DesignWeekly />)} />
          <Route
            path="snippets"
            element={page(
              <SnippetsView
                items={snippets}
                onRemove={async (id) => setSnippets((old) => old.filter((s) => s.id !== id))}
              />,
            )}
          />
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
      </SnippetSaveProvider>
    </PathBaseProvider>
  );
}

function DesignIncidents() {
  const { members, meId } = useDesign();
  const me = members.find((m) => m.id === meId)!;
  const [rows, setRows] = useState<Incident[]>(() => [
    {
      title: "登录请求超时",
      ownerId: me.id,
      owner: me.name,
      impact: "使用邮箱登录的成员",
      description: "发布后登录页一直显示加载中。",
      id: "sample",
      occurredAt: Date.now() - 3600000,
      status: "active",
      timeline: [],
    },
  ]);
  return (
    <IncidentsView
      members={members}
      incidents={rows}
      create={async (body) => {
        const row: Incident = {
          ...body,
          id: crypto.randomUUID(),
          owner: members.find((m) => m.id === body.ownerId)!.name,
          status: "active",
          timeline: [],
        };
        setRows((old) => [row, ...old].toSorted((a, b) => b.occurredAt - a.occurredAt));
        return row;
      }}
      append={async ({ id, body }) => {
        const entry = { ...body, author: me.name, id: crypto.randomUUID(), at: Date.now() };
        setRows((old) =>
          old.map((row) => {
            if (row.id !== id) return row;
            const timeline = [...row.timeline, entry];
            return { ...row, timeline, status: incidentStatus(timeline) };
          }),
        );
      }}
    />
  );
}

function DesignMilestones() {
  const s = useDesign();
  const [items, setItems] = useState<Milestone[]>(() => [
    {
      id: "review",
      name: "文档评审",
      targetDate: teamDay(Date.now() - 86400000, s.timezone),
      ownerId: s.meId,
      status: "pending",
      description: "",
    },
    {
      id: "release",
      name: "发布候选版本",
      targetDate: teamDay(Date.now() + 86400000, s.timezone),
      ownerId: s.meId,
      status: "active",
      description: "确认安装说明和升级步骤。",
    },
  ]);
  return (
    <MilestonesView
      items={items}
      members={s.members}
      timezone={s.timezone}
      onSave={async (body, id = crypto.randomUUID()) => {
        setItems((old) =>
          [...old.filter((m) => m.id !== id), { ...body, id }].toSorted((a, b) =>
            a.targetDate.localeCompare(b.targetDate),
          ),
        );
      }}
      onRemove={async (id) => setItems((old) => old.filter((m) => m.id !== id))}
    />
  );
}
