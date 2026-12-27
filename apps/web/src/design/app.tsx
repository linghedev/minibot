/**
 * 设计稿：挂在 `/design` 下，用和正式版同一套页面组件（`views/`），数据来自 `design/store.ts` 的假后端。
 * 这里的每个容器只做三件事：从假数据里取出页面要的东西、把页面的回调接到假后端、处理跳转。
 * 正式版的页面（`pages/`）做的是同样的事，只是数据来自 server。
 * 由 routes.tsx 按需加载，正式页面的打包不含这些代码。
 */
import { ChatSession } from "#components/chat/session.tsx";
import { type ReactNode, useMemo, useState } from "react";
import { Route, Routes, useNavigate, useParams, useSearchParams } from "react-router";
import { BotFrame, type BotTab } from "#components/layout/bot-header.tsx";
import type { ConversationDirectory } from "#components/chat/conversation.tsx";
import type { MentionCandidate } from "#components/chat/composer.tsx";
import { NewBotDialog, NewChatDialog } from "#components/bots/create-dialogs.tsx";
import { FileTextProvider, FileTextView } from "#components/files/file-preview.tsx";
import { BotLooksProvider } from "#components/graphics/bot-avatar.tsx";
import { NotFound, PLACEHOLDER_BOT_ID, Shell } from "#components/layout/layout.tsx";
import { ModelLoginDialog } from "#components/models/model-login.tsx";
import { useDesignSidebar } from "./sidebar.ts";
import { Sidebar } from "#components/layout/sidebar.tsx";
import { deliverableWhere } from "#components/files/deliverable-list.tsx";
import { designTeamMemory } from "./board.ts";
import { designUpload } from "./attachments.tsx";
import { designDeliverables, designDeliverMessage, designFileText } from "./deliverables.ts";
import { DESIGN_CONNECTIONS, designFillSecret } from "./connections.tsx";
import { Gallery } from "./gallery.tsx";
import { DesignReads } from "./reads.tsx";
import { actions, useDesign } from "./store.ts";
import { addMachineCommands } from "#lib/machines/commands.ts";
import {
  type BoardTab,
  type SettingsSection,
  SETTINGS_SECTIONS,
  settingsRoute,
  PathBaseProvider,
  paths,
} from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { BoardFrame } from "#views/board/frame.tsx";
import { BoardConnectionsView } from "#views/board/connections.tsx";
import { BoardDeliverablesView } from "#views/board/deliverables.tsx";
import { BoardMemoryView } from "#views/board/memory.tsx";
import { BoardSkillsView, SkillDetailView, SkillFileView } from "#views/board/skills.tsx";
import { BotChatView } from "#views/bot/chat.tsx";
import { BotDetailsView } from "#views/bot/details.tsx";
import { BotDeliverablesView } from "#views/bot/deliverables.tsx";
import { BotRoutinesView } from "#views/bot/routines.tsx";
import { BotSettingsView } from "#views/bot/settings.tsx";
import { GroupChatView } from "#views/chat/group-chat.tsx";
import { MachinesView } from "#views/machines.tsx";
import type { Bot, ChatImpact, FileRef, Owner, Skill } from "@minibot/protocol/api";
import { EntryCard, LoginView, SetupView } from "#views/auth/onboarding.tsx";
import { ResetPasswordView } from "#views/auth/reset-password.tsx";
import { SettingsView } from "#views/settings/settings.tsx";
import { commonTimezones } from "#lib/text/timezones.ts";
import { onlinePi } from "#lib/skills/skills.ts";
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
  return useMemo(
    () => ({
      meId: s.meId,
      bots: new Map(s.bots.map((b) => [b.id, b])),
      members: new Map(s.members.map((m) => [m.id, m])),
      offline: new Set(
        s.bots
          .filter((b) => b.machineId && !s.machines.find((m) => m.id === b.machineId)?.online)
          .map((b) => b.id),
      ),
      skills: DESIGN_SKILLS.list,
      pi: onlinePi(s.machines),
      connections: CONNECTION_IDS,
    }),
    [s.meId, s.bots, s.members, s.machines],
  );
}

function useCandidates(): MentionCandidate[] {
  const s = useDesign();
  return s.bots.map((b) => {
    const machine = s.machines.find((m) => m.id === b.machineId);
    if (!b.machineId) return { name: b.name, botId: b.id, detail: "没有机器", online: true };
    return {
      name: b.name,
      botId: b.id,
      detail: machine?.name ?? "",
      online: Boolean(machine?.online),
    };
  });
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
  const me = s.members.find((m) => m.id === s.meId)!;
  const sidebar = (
    <Sidebar
      bots={s.bots}
      chats={s.chats}
      machines={s.machines}
      {...sidebarState}
      me={me}
      now={now}
      onNewBot={() => setNewBot(true)}
      onNewChat={() => setNewChat(true)}
      onLogout={() => navigate(to.login)}
    />
  );
  return (
    <BotLooksProvider value={looks}>
      <FileTextProvider value={renderDesignFileText}>
        <Shell sidebar={sidebar}>
          <ChatSession
            key={s.meId}
            chats={s.chats}
            machines={s.machines}
            onMoveBot={actions.moveBot}
            onNewBot={() => setNewBot(true)}
          >
            {children}
          </ChatSession>
          <NewBotDialog
            open={newBot}
            onOpenChange={setNewBot}
            machines={s.machines}
            providers={s.providers}
            defaultModel={s.defaultModel}
            takenNames={new Set(s.bots.map((b) => b.name))}
            onCreate={(draft) => navigate(to.bot(actions.createBot(draft)))}
          />
          <NewChatDialog
            open={newChat}
            onOpenChange={setNewChat}
            onCreate={(name) => navigate(to.chat(actions.createChat(name)))}
          />
        </Shell>
      </FileTextProvider>
    </BotLooksProvider>
  );
}

function DesignBot({ tab }: { tab: BotTab }) {
  const s = useDesign();
  const [removed, setRemoved] = useState<ReadonlySet<string>>(new Set());
  const dir = useDir();
  const now = useNow(false);
  const navigate = useNavigate();
  const { botId } = useParams();
  const bot = s.bots.find((b) => b.id === botId);
  if (!bot) return <NotFound what=" Bot" />;
  const machine = s.machines.find((m) => m.id === bot.machineId);
  const routines = s.routines.filter((r) => r.botId === bot.id);
  const messages = s.messages.filter((m) => m.chatId === bot.chatId);
  // file-server 的对话末尾多一条带文件卡片的回复（D2），和 `design/deliverables.ts` 里的假成果对应。
  if (bot.id === "bot-fs-26") messages.push(designDeliverMessage(bot.chatId, bot.id, now));
  const deliverables = designDeliverables(now).filter(
    (d) => d.botId === bot.id && !removed.has(d.id),
  );
  const mentions = new Set([...s.bots.map((b) => b.name), ...s.members.map((m) => m.name)]);
  return (
    <BotFrame
      key={bot.id}
      bot={bot}
      machine={machine}
      active={tab}
      chat={
        <BotChatView
          bot={bot}
          machine={machine}
          running={messages.some((m) => m.run?.status === "running")}
          messages={messages}
          dir={dir}
          now={now}
          onSend={(text) => actions.send(bot.chatId, text)}
          onStop={actions.stop}
          onFillSecret={designFillSecret}
          upload={designUpload}
        />
      }
    >
      {tab === "details" && (
        <BotDetailsView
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
      {tab === "deliverables" && (
        <BotDeliverablesView
          bot={bot}
          items={deliverables}
          now={now}
          timezone={s.timezone}
          where={(item) => deliverableWhere(item, s.chats, to)}
          onDelete={(item) => setRemoved(new Set([...removed, item.id]))}
        />
      )}
      {tab === "settings" && (
        <BotSettingsView
          bot={bot}
          machine={machine}
          machines={s.machines}
          providers={s.providers}
          defaultModel={s.defaultModel}
          takenNames={new Set(s.bots.filter((b) => b.id !== bot.id).map((b) => b.name))}
          routineCount={routines.length}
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
  // 确认弹窗打开时算一次要删掉什么，和正式页面打开时才向 server 要一样。
  const [impact, setImpact] = useState<ChatImpact>();
  const chat = s.chats.find((c) => c.id === chatId);
  if (chat?.kind !== "group") return <NotFound what="群聊" />;
  return (
    <GroupChatView
      key={chat.id}
      chat={chat}
      messages={s.messages.filter((m) => m.chatId === chat.id)}
      dir={dir}
      now={now}
      candidates={candidates}
      onSend={(text) => actions.send(chat.id, text)}
      onStop={actions.stop}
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

function DesignMachines() {
  const s = useDesign();
  const now = useNow(false);
  const navigate = useNavigate();
  const [newBotOn, setNewBotOn] = useState<string>();
  return (
    <>
      <MachinesView
        machines={s.machines}
        bots={s.bots}
        addCommands={addMachineCommands(s.serverUrl, s.joinKey)}
        now={now}
        onRename={actions.renameMachine}
        onRemove={actions.removeMachine}
        onNewBot={setNewBotOn}
      />
      <NewBotDialog
        open={Boolean(newBotOn)}
        onOpenChange={(open) => !open && setNewBotOn(undefined)}
        machineId={newBotOn}
        machines={s.machines}
        providers={s.providers}
        defaultModel={s.defaultModel}
        takenNames={new Set(s.bots.map((b) => b.name))}
        onCreate={(draft) => navigate(to.bot(actions.createBot(draft)))}
      />
    </>
  );
}

// 看板「技能」：地址里有 `skillId` 时是这条技能的详情，否则是列表。文件的内容直接从假数据里找。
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
  if (!skillId) return <BoardSkillsView skills={skills} bots={bots} now={now} />;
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

// 看板的「记忆」用 `board.ts` 推出来的假数据，「成果」用 `deliverables.ts` 的，「技能」用 `skills.ts` 的，「连接」用 `connections.tsx` 的；地址带 ?empty 时看空状态。
function DesignBoard({ tab }: { tab: BoardTab }) {
  const s = useDesign();
  const { chats, timezone } = s;
  const now = useNow(false);
  const [params] = useSearchParams();
  const empty = params.has("empty");
  const memory = designTeamMemory(empty ? "" : s.memory, now);
  const bots = empty ? [] : s.bots;
  return (
    <BoardFrame>
      {tab === "memory" && <BoardMemoryView memory={memory} bots={bots} now={now} />}
      {tab === "skills" && (
        <DesignSkills skills={empty ? [] : DESIGN_SKILLS.list} bots={bots} now={now} />
      )}
      {tab === "connections" && (
        <BoardConnectionsView connections={DESIGN_CONNECTIONS} bots={bots} chats={chats} />
      )}
      {tab === "deliverables" && (
        <BoardDeliverablesView
          items={designDeliverables(now)}
          bots={new Map(bots.map((b) => [b.id, b]))}
          now={now}
          timezone={timezone}
          where={(item) => deliverableWhere(item, chats, to)}
          more={{ hasMore: true, loading: false, onLoad: () => {} }}
        />
      )}
    </BoardFrame>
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
  const now = useNow(false);
  const [updatedAt, setUpdatedAt] = useState(Date.now);
  // 地址带 ?env 时假装加入密钥来自 server 的环境变量 MINIBOT_JOIN_KEY。
  const [params] = useSearchParams();
  return (
    <SettingsView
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
          joinKey: s.joinKey,
          joinKeyFromEnv: params.has("env"),
          fileBytes: 67 * 1024,
        },
      }}
      members={{ data: s.members }}
      meId={s.meId}
      resets={s.resets}
      invite={s.invite}
      now={now}
      onTimezone={actions.setTimezone}
      onInvite={actions.createInvite}
      onChangePassword={actions.changePassword}
      onReset={actions.createReset}
      onRemove={actions.removeMember}
      onRotateJoinKey={actions.rotateJoinKey}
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

const page = (element: ReactNode) => <DesignShell>{element}</DesignShell>;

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
        <Route path="bots/:botId/deliverables" element={page(<DesignBot tab="deliverables" />)} />
        <Route path="bots/:botId/settings" element={page(<DesignBot tab="settings" />)} />
        <Route path="chats/:chatId" element={page(<DesignChat />)} />
        <Route path="machines" element={page(<DesignMachines />)} />
        <Route path="board" element={page(<DesignBoard tab="memory" />)} />
        <Route path="board/skills" element={page(<DesignBoard tab="skills" />)} />
        <Route path="board/skills/:skillId" element={page(<DesignBoard tab="skills" />)} />
        <Route path="board/connections" element={page(<DesignBoard tab="connections" />)} />
        <Route path="board/deliverables" element={page(<DesignBoard tab="deliverables" />)} />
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
