/**
 * 装配：按依赖顺序建好各功能的 service，挂上全部路由，把工具登记表交给 hub。
 * `main.ts` 和测试（`testing/app.ts` 的 `testDeps`）都用这里的 `assemble`，测试不另外接一遍线，不同的只有 `AppConfig` 里的几项。
 * 这里只建对象，不开始任何后台的工作：收拾上次没结束的任务、排定时、去连 MCP 服务、清文件由 `main.ts` 在开始监听前做。
 *
 * 依赖的先后：
 * - `events` 最先建，几乎每个模块都往网页发事件；建主机 Bot（`hostBot`）接着建，machines、account 都用到它。
 * - hub 要先于 `runs`、`routines`、`connections` 建（它们用到 hub），所以工具登记表（`tools.ts`）经一个函数在被调用时才取这些模块。
 *   hub 收到的 `hello` 交给握手鉴权（`features/machines/machine-auth.service.ts`）；报上来的机器、Bot 记忆交给
 *   `features/machines/persist.service.ts` 写库；任务的回复和结果由 `runs`（`features/chats/`）写库，它自己往 hub 上登记回调。
 * - hub 之后建文件（`files`、`attachments`），再建对话：执行中的任务和写库队列（`live`）交给消息这一层（`messages`）、已读（`reads`）
 *   和 `runs` 共用，所以这三个互相不引用，按 `messages`、`reads`、`runs` 的先后建。
 * - 下发任务时由各功能提供的字段（`job-context.ts`）由这里交给 `runs`，功能不 import 它。技能清单和连接工具来自
 *   `skills`、`connections` 的 service，它们在 `runs` 之后建，交给 `runs` 的函数在下发任务时才取它们。
 * - 一个功能要用另一个功能的动作时，由这里把函数交进去（如 bots 拿到 `runs.exclusive`），
 *   所以 `features/` 之间不靠 import 拿别的功能的 service 实例。
 * - 接口最后建（`createApi`）：每个请求先按 cookie 认登录会话（`features/account/account.service.ts`），出错统一由 `handleError` 转成响应。
 *   每个功能的 routes 只收自己的 service。
 */
import { createDraftRoutes } from "#features/im/drafts.routes.ts";
import { createDraftsService, type DraftsService } from "#features/im/drafts.service.ts";
import type { Connect } from "#features/im/adapter.ts";
import { createImHooks, createImRoutes } from "#features/im/im.routes.ts";
import { createImService, type ImService } from "#features/im/im.service.ts";
import { routing } from "#features/im/delivery.service.ts";
import { Hono } from "hono";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { setSessionCookie } from "#core/http/cookie.ts";
import type { ApiEnv } from "#core/http/env.ts";
import { handleError } from "#core/http/errors.ts";
import { resolveServerUrl } from "#core/http/server-url.ts";
import { createHub, type Hub } from "#core/hub/hub.ts";
import { type Models, streamHandler } from "#core/llm/llm.ts";
import { createEvents, type Events } from "#core/ws/events.ts";
import type { Authenticate } from "#core/ws/sockets.ts";
import { type AccountService, createAccountService } from "#features/account/account.service.ts";
import { createInvitesRoutes } from "#features/account/invites.routes.ts";
import { createRolesRoutes } from "#features/roles/roles.routes.ts";
import { createRolesService } from "#features/roles/roles.service.ts";
import { createApprovalsRoutes } from "#features/approvals/approvals.routes.ts";
import { createApprovalsService } from "#features/approvals/approvals.service.ts";
import { createStandupsRoutes } from "#features/standups/standups.routes.ts";
import {
  createStandupsService,
  type StandupsService,
} from "#features/standups/standups.service.ts";
import { createMembersRoutes } from "#features/account/members.routes.ts";
import { createPasswordRoutes } from "#features/account/password.routes.ts";
import { createSessionRoutes } from "#features/account/session.routes.ts";
import { createBlueprintRoutes } from "#features/blueprints/blueprints.routes.ts";
import { createBlueprintService } from "#features/blueprints/blueprints.service.ts";
import { createBotsRoutes } from "#features/bots/bots.routes.ts";
import { type BotsService, createBotsService } from "#features/bots/bots.service.ts";
import { createHostBotService, type HostBotService } from "#features/bots/host-bot.service.ts";
import { createProjectsRoutes } from "#features/projects/projects.routes.ts";
import { createProjectsService } from "#features/projects/projects.service.ts";
import { createTagsService } from "#features/tags/tags.service.ts";
import { createTagsRoutes } from "#features/tags/tags.routes.ts";
import { createWorkflows } from "#features/chats/workflows.service.ts";
import { createWorkflowRoutes } from "#features/chats/workflows.routes.ts";
import { createChatTaskTodosRoutes } from "#features/chatTaskTodos/chatTaskTodos.routes.ts";
import { createChatTaskTodosService } from "#features/chatTaskTodos/chatTaskTodos.service.ts";
import { createChatsRoutes } from "#features/chats/chats.routes.ts";
import { type ChatsService, createChatsService } from "#features/chats/chats.service.ts";
import { createLiveRuns } from "#features/chats/live-runs.ts";
import { createTeamSkillsService } from "#features/team-skills/team-skills.service.ts";
import { createTeamSkillsRoutes } from "#features/team-skills/team-skills.routes.ts";
import { createScheduledService } from "#features/chats/scheduled.service.ts";
import { createMessagesRoutes } from "#features/chats/messages.routes.ts";
import { createMessagesService, type MessagesService } from "#features/chats/messages.service.ts";
import { createPollsRoutes } from "#features/chats/polls.routes.ts";
import { createPollsService } from "#features/chats/polls.service.ts";
import { createReminderRoutes } from "#features/chats/reminders.routes.ts";
import { createReminderService } from "#features/chats/reminders.service.ts";
import { createReadsRoutes } from "#features/chats/reads.routes.ts";
import { createReadsService, type ReadsService } from "#features/chats/reads.service.ts";
import { createRunsService, type RunsService } from "#features/chats/runs.service.ts";
import { createConnectionsRoutes } from "#features/connections/connections.routes.ts";
import {
  type ConnectionsService,
  createConnectionsService,
} from "#features/connections/connections.service.ts";
import { createPool } from "#features/connections/pool.service.ts";
import {
  type AttachmentsService,
  createAttachmentsService,
} from "#features/files/attachments.service.ts";
import { createDeliverablesRoutes } from "#features/files/deliverables.routes.ts";
import {
  createDeliverablesService,
  type DeliverablesService,
} from "#features/files/deliverables.service.ts";
import { createDocsService, type DocsService } from "#features/docs/docs.service.ts";
import { createHandoffsRoutes } from "#features/handoffs/handoffs.routes.ts";
import { createHandoffsService } from "#features/handoffs/handoffs.service.ts";
import { createReleaseRoutes } from "#features/releases/releases.routes.ts";
import { createReleaseService } from "#features/releases/releases.service.ts";
import { createWeeklyService, type WeeklyService } from "#features/weekly/weekly.service.ts";
import { createWeeklyRoutes } from "#features/weekly/weekly.routes.ts";
import { createSearchRoutes } from "#features/search/search.routes.ts";
import { createSavedRoutes } from "#features/saved/saved.routes.ts";
import { createSavedService } from "#features/saved/saved.service.ts";
import { createDocsRoutes } from "#features/docs/docs.routes.ts";
import { createArtifactsRoutes } from "#features/files/artifacts.routes.ts";
import { createArtifactsService } from "#features/files/artifacts.service.ts";
import { createFilesRoutes } from "#features/files/files.routes.ts";
import { createFilesService, type FilesService } from "#features/files/files.service.ts";
import { createUploadsRoutes } from "#features/files/uploads.routes.ts";
import {
  createDeviceOperations,
  type DeviceOperations,
} from "#features/devices/operations.service.ts";
import { createDeviceRoutes } from "#features/devices/devices.routes.ts";
import { createMachineAuthService } from "#features/machines/machine-auth.service.ts";
import { createRetrosRoutes } from "#features/retros/retros.routes.ts";
import { createRetrosService } from "#features/retros/retros.service.ts";
import { createMachinesRoutes } from "#features/machines/machines.routes.ts";
import {
  createMachinesService,
  type MachinesService,
} from "#features/machines/machines.service.ts";
import { createPersistService, type PersistService } from "#features/machines/persist.service.ts";
import { createCalendarRoutes } from "#features/calendar/calendar.routes.ts";
import { createCalendarService } from "#features/calendar/calendar.service.ts";
import { createIntakeRoutes } from "#features/intake/intake.routes.ts";
import { createIntakeService } from "#features/intake/intake.service.ts";
import { createOncallRoutes } from "#features/oncall/oncall.routes.ts";
import { createOncallService, type OncallService } from "#features/oncall/oncall.service.ts";
import { createSprintsService } from "#features/sprints/sprints.service.ts";
import { createSprintsRoutes } from "#features/sprints/sprints.routes.ts";
import { createTimeLogRoutes } from "#features/time-logs/time-logs.routes.ts";
import { createTimeLogService } from "#features/time-logs/time-logs.service.ts";
import { createKanbanTodosRoutes } from "#features/kanbanTodos/kanbanTodos.routes.ts";
import { createKanbanTodosService } from "#features/kanbanTodos/kanbanTodos.service.ts";
import { createHookRoutes, createRoutinesRoutes } from "#features/routines/routines.routes.ts";
import {
  createRoutinesService,
  type RoutinesService,
} from "#features/routines/routines.service.ts";
import { type Clock, createScheduler } from "#features/routines/scheduler.service.ts";
import type { JoinKeyService } from "#features/settings/join-key.service.ts";
import { createProvidersRoutes } from "#features/settings/providers.routes.ts";
import {
  createProvidersService,
  type ProvidersService,
} from "#features/settings/providers.service.ts";
import { createSettingsRoutes } from "#features/settings/settings.routes.ts";
import {
  createSettingsService,
  readSettings,
  type SettingsService,
} from "#features/settings/settings.service.ts";
import { createBlockersRoutes } from "#features/blockers/blockers.routes.ts";
import { createBlockersService } from "#features/blockers/blockers.service.ts";
import { createSkillsRoutes } from "#features/skills/skills.routes.ts";
import { createSkillsService, type SkillsService } from "#features/skills/skills.service.ts";
import { createBookmarksRoutes } from "#features/bookmarks/bookmarks.routes.ts";
import { createBookmarksService } from "#features/bookmarks/bookmarks.service.ts";
import { createGlossaryRoutes } from "#features/glossary/glossary.routes.ts";
import {
  createGlossaryService,
  type GlossaryService,
} from "#features/glossary/glossary.service.ts";
import { createAnnouncementRoutes } from "#features/announcements/announcements.routes.ts";
import { createAnnouncementService } from "#features/announcements/announcements.service.ts";
import { createGoalRoutes } from "#features/goals/goals.routes.ts";
import { createGoalService } from "#features/goals/goals.service.ts";
import { createDecisionsRoutes } from "#features/decisions/decisions.routes.ts";
import {
  createDecisionsService,
  type DecisionsService,
} from "#features/decisions/decisions.service.ts";
import { createTablesRoutes } from "#features/tables/tables.routes.ts";
import { createTablesService, type TablesService } from "#features/tables/tables.service.ts";
import { createBugRoutes } from "#features/bugs/bugs.routes.ts";
import { createBugService } from "#features/bugs/bugs.service.ts";
import { createIncidentsRoutes } from "#features/incidents/incidents.routes.ts";
import { createIncidentsService } from "#features/incidents/incidents.service.ts";
import { createMilestonesRoutes } from "#features/milestones/milestones.routes.ts";
import {
  createMilestonesService,
  type MilestonesService,
} from "#features/milestones/milestones.service.ts";
import { createReleaseRoutes as createReleaseCheckRoutes } from "#features/release-checks/release-checks.routes.ts";
import { createRequestsRoutes } from "#features/requests/requests.routes.ts";
import { createRequestsService } from "#features/requests/requests.service.ts";
import { createSnippetsRoutes } from "#features/snippets/snippets.routes.ts";
import {
  createSnippetsService,
  type SnippetsService,
} from "#features/snippets/snippets.service.ts";
import { createNudgesRoutes } from "#features/nudges/nudges.routes.ts";
import { createNudgesService, type NudgesService } from "#features/nudges/nudges.service.ts";
import { createAgendaRoutes } from "#features/agendas/agendas.routes.ts";
import { createAgendaService } from "#features/agendas/agendas.service.ts";
import { createMeetingsRoutes } from "#features/meetings/meetings.routes.ts";
import { createMeetingsService } from "#features/meetings/meetings.service.ts";
import { createCannedReplyRoutes } from "#features/canned-replies/canned-replies.routes.ts";
import { createCannedReplyService } from "#features/canned-replies/canned-replies.service.ts";
import { createTodosService } from "#features/todos/todos.service.ts";
import { createTodosRoutes } from "#features/todos/todos.routes.ts";
import { createTeamMemoryRoutes } from "#features/team-memory/team-memory.routes.ts";
import {
  createTeamMemoryService,
  type TeamMemoryService,
} from "#features/team-memory/team-memory.service.ts";
import { createKnowledgeRoutes } from "#features/knowledge/knowledge.routes.ts";
import {
  createKnowledgeService,
  type KnowledgeService,
} from "#features/knowledge/knowledge.service.ts";
import { jobContext } from "./job-context.ts";
import { callHandlers } from "./tools.ts";

/** `assemble` 的输入：`main.ts` 从环境变量和数据库里读出来，测试换成固定的值。 */
export type AppConfig = {
  imConnect?: Connect;
  /** 已经检查过、迁移完的数据库。 */
  db: Db;
  /** pi 的模型运行时。 */
  models: Models;
  /** 实际生效的加入密钥（环境变量 `MINIBOT_JOIN_KEY` 盖过数据库里的那一把时是环境变量的值）和更换它。 */
  joinKey: JoinKeyService;
  /** 主机加入密钥：只交给 server 自己拉起的主机 runner，凭它以主机加入。 */
  hostKey: string;
  /** 仅部署者配置，用于登记额外的工作环境。 */
  workspaceKey?: string | undefined;
  /** 环境变量 `MINIBOT_URL` 的值（已去掉结尾的 `/`），没设时是 `undefined`，按网页的请求推断。 */
  serverUrl: string | undefined;
  /** 还没有网页请求可以推断地址时，Bot 拿到的 webhook 链接用的地址，如 `http://localhost:3000`。 */
  fallbackUrl: string;
  /** 成果和附件的文件存在哪个目录，不给就是数据目录下的 `files/`。 */
  filesDir?: string;
  /** 例行任务用的时钟，不给就是系统时钟。 */
  clock?: Clock;
};

/**
 * 装配出来的全部模块：各功能的 service，加上数据库、hub、往网页发事件和 server 对外的地址。
 * 每个功能的 routes 只拿到自己的 service。
 */
type Modules = {
  handoffs: ReturnType<typeof createHandoffsService>;
  drafts: DraftsService;
  im: ImService;
  /** 已经检查过、迁移完的数据库。 */
  db: Db;
  /** runner 的连接和执行中的任务。 */
  hub: Hub;
  /** 团队成员发起和处理审批。 */
  approvals: ReturnType<typeof createApprovalsService>;
  /** 往网页发事件（`/ws`）。 */
  events: Events;
  /** 环境变量 `MINIBOT_URL` 的值（已去掉结尾的 `/`）；没设时是 `undefined`，按网页的请求推断。 */
  serverUrl: string | undefined;
  /** 消息和任务：派发并唤醒 Bot、插话、停止、重启后收拾、等被停掉的任务存完（chats）。 */
  runs: RunsService;
  weekly: WeeklyService;
  scheduled: ReturnType<typeof createScheduledService>;
  docs: DocsService;
  /** 存消息、取消息、替 Bot 发消息（chats）。 */
  messages: MessagesService;
  /** 项目成员、资料归属和任务背景。 */
  projects: ReturnType<typeof createProjectsService>;
  /** 对话的列出、新建群聊、删除（chats）。 */
  chats: ChatsService;
  workflows: ReturnType<typeof createWorkflows>;
  chatTaskTodos: ReturnType<typeof createChatTaskTodosService>;
  /** 未读和标记已读（chats）。 */
  reads: ReadsService;
  /** 成果和附件的文件存储（files）：存、取、删、定期清理。 */
  files: FilesService;
  /** 附件的上传、校验和任务能下载哪些（files）。 */
  attachments: AttachmentsService;
  /** 成果的列出、删除和交付（files）。 */
  deliverables: DeliverablesService;
  artifacts: ReturnType<typeof createArtifactsService>;
  /** Bot 的增删改查（bots）。 */
  bots: BotsService;
  blueprints: ReturnType<typeof createBlueprintService>;
  /** 首次初始化时建主机 Bot（bots）。 */
  hostBot: HostBotService;
  /** 登录会话、成员、邀请、密码（account）。 */
  account: AccountService;
  standups: StandupsService;
  /** 全团队的设置（settings）。 */
  settings: SettingsService;
  /** 实际生效的加入密钥和更换它（settings）。由 `main.ts` 建好放在 `AppConfig` 里交进来。 */
  joinKey: JoinKeyService;
  /** 模型接入（settings）。 */
  providers: ProvidersService;
  /** 团队回顾的收集、整理与确认。 */
  retros: ReturnType<typeof createRetrosService>;
  /** 机器的列表、改名、移除（machines）。 */
  machines: MachinesService;
  devices: DeviceOperations;
  deviceIdentity: DeviceOperations["identity"];
  /** runner 上报内容的落库队列（machines）：测试里用 `persist.settled()` 等落库完成。 */
  persist: PersistService;
  /** 例行任务（routines）：增删改查、webhook、定时器的开始和停止。 */
  routines: RoutinesService;
  /** 团队值班与交接。 */
  oncall: OncallService;
  /** 团队迭代计划和事项进度。 */
  sprints: ReturnType<typeof createSprintsService>;
  timeLogs: ReturnType<typeof createTimeLogService>;
  /** 技能（skills，D4）。 */
  skills: SkillsService;
  blockers: ReturnType<typeof createBlockersService>;
  /** 连接（connections，MCP，D5）：连接的增删改查、凭证、和 MCP 服务的连接的开始和断开。 */
  connections: ConnectionsService;
  tables: TablesService;
  /** 只向参与的成员发送站内催办。 */
  nudges: NudgesService;
  agendas: ReturnType<typeof createAgendaService>;
  cannedReplies: ReturnType<typeof createCannedReplyService>;
  todos: ReturnType<typeof createTodosService>;
  /** 团队记忆（team-memory，D6）。 */
  teamMemory: TeamMemoryService;
  knowledge: KnowledgeService;
  bookmarks: ReturnType<typeof createBookmarksService>;
  /** 成员维护的团队术语和任务用词。 */
  glossary: GlossaryService;
  /** 团队目标。 */
  goals: ReturnType<typeof createGoalService>;
  decisions: DecisionsService;
  tags: ReturnType<typeof createTagsService>;
  bugs: ReturnType<typeof createBugService>;
  milestones: MilestonesService;
  requests: ReturnType<typeof createRequestsService>;
  snippets: SnippetsService;
  meetings: ReturnType<typeof createMeetingsService>;
};

/**
 * 装配好的一套 server：全部模块（`Modules`）、`/ws` 握手时认网页连接的函数（交给 `core/ws/sockets.ts` 的 `mountSockets`），
 * 和挂好全部路由的 HTTP 应用。
 */
export type App = Modules & {
  /** pi 的模型运行时。 */
  models: Models;
  /** 按 cookie 认出网页的 `/ws` 连接是哪个登录会话的，和 HTTP 接口认的是同一个。 */
  authenticate: Authenticate;
  /**
   * HTTP 应用：`/api/health`、`/api/stream`（模型转发，runner 用任务令牌调）、`createApi` 的全部接口。
   * 网页的静态文件不在这里，由 `main.ts` 挂在后面。
   */
  http: Hono;
};

/**
 * 按依赖顺序建好全部模块和 HTTP 应用（见本文件开头）。每调用一次得到一套新的 hub 和 events。
 * 不开始任何后台的工作，也不监听端口。
 */
export function assemble(config: AppConfig): App {
  const { db, models, joinKey, serverUrl } = config;
  const events = createEvents();
  const hostBot = createHostBotService({ db, events });
  const persist = createPersistService({ db, events, hostBot });
  const knowledge = createKnowledgeService({ db, events });
  const glossary = createGlossaryService(db);
  const decisions = createDecisionsService(db);
  const tables = createTablesService(db, events);
  const teamMemory = createTeamMemoryService({ db, events });
  const machineAuth = createMachineAuthService({
    db,
    events,
    joinKey: joinKey.current,
    hostKey: config.hostKey,
    workspaceKey: config.workspaceKey,
  });
  const hub = createHub(machineAuth.admit, {
    onConnect(hello) {
      persist.connected(hello);
      events.publish({ type: "changed", resource: "bots" });
    },
    onDisconnect(machineId) {
      persist.disconnected(machineId);
      events.publish({ type: "changed", resource: "bots" });
    },
    onMemory: persist.memory,
    onLateMemory: persist.lateMemory,
    calls: callHandlers(() => ({
      drafts,
      runs,
      routines,
      skills,
      connections,
      tables,
      teamMemory,
      docs,
      devices,
      im,
    })),
  });
  const devices = createDeviceOperations({ db, hub, events });
  const files = createFilesService({ db, dir: config.filesDir });
  const attachments = createAttachmentsService({ db, hub, files });
  const live = createLiveRuns(hub);
  const messages = createMessagesService({ db, events, live, attachments });
  const projects = createProjectsService(db, events);
  const reads = createReadsService({ db, events, settled: live.settled });
  const runs = createRunsService({
    routing,
    db,
    hub,
    models,
    events,
    messages,
    live,
    attachments,
    reads,
    invalidateDeviceAccess: devices.invalidate,
    invalidateComputer: devices.invalidateComputer,
    computerAvailable: devices.identity.computerAvailable,
    checkDevices: devices.identity.checkDevices,
    jobContext: (input) =>
      jobContext(
        { skills, connections, attachments, knowledge, glossary, projects, decisions },
        input,
      ),
  });
  const im: ImService = createImService({
    db,
    runs,
    files,
    attachments,
    messages,
    connect: config.imConnect,
  });
  const deliverables = createDeliverablesService({ db, hub, events, files });
  const docs = createDocsService({
    models,
    db,
    events,
    runs,
    hub,
    deliverFile: deliverables.deliver,
    routineChanged: devices.routineChanged,
  });
  const skills = createSkillsService({ db, events });
  const pool = createPool({ db, events });
  const connections = createConnectionsService({
    db,
    hub,
    events,
    messages,
    pool,
    settled: runs.settled,
  });
  const defaultTimezone = async () => (await readSettings(db)).defaultTimezone;
  const scheduler = createScheduler({
    db,
    events,
    document: docs.routine,
    dispatch: runs.dispatch,
    onEnded: runs.onEnded,
    defaultTimezone,
    clock: config.clock,
  });
  const routines = createRoutinesService({
    summarizeDevices: devices.grants.summarize,
    routineChanged: devices.routineChanged,
    db,
    events,
    scheduler,
    defaultTimezone,
    serverUrl,
    fallbackUrl: config.fallbackUrl,
  });
  const chats = createChatsService({
    forProject: projects.forChat,
    db,
    hub,
    events,
    reads,
    settled: runs.settled,
    removeRoutine: (id) => routines.remove(id),
    exclusive: runs.exclusive,
  });
  const bots = createBotsService({
    db,
    hub,
    events,
    models,
    messages,
    exclusive: runs.exclusive,
    settled: runs.settled,
    memorySettled: persist.settled,
    grantsRevoked: devices.grantsRevoked,
    pruneConnections: () => connections.prune(),
    onRemoved: async (id) => {
      im.removed(id);
      await docs.botRemoved(id);
    },
  });
  const account = createAccountService({ db, events, hostBot, removed: devices.removeMember });
  const settings = createSettingsService({
    db,
    models,
    events,
    joinKey,
    serverUrl,
    timezoneChanged: (ids) => routines.timezoneChanged(ids),
    grantsRevoked: devices.grantsRevoked,
  });
  const providers = createProvidersService({
    db,
    models,
    events,
    grantsRevoked: devices.grantsRevoked,
  });
  const machines = createMachinesService({
    db,
    hub,
    events,
    persist,
    settled: runs.settled,
    exclusive: runs.exclusive,
  });
  const drafts = createDraftsService(db, runs, docs, messages);
  const standups = createStandupsService({
    db,
    events,
    defaultTimezone,
    now: () => config.clock?.now() ?? Date.now(),
  });
  const deps: Modules = {
    approvals: createApprovalsService(db, events),
    decisions,
    handoffs: createHandoffsService(db),
    workflows: createWorkflows(db, chats, runs, live),
    drafts,
    oncall: createOncallService({ db, events, defaultTimezone }),
    sprints: createSprintsService(db, events),
    standups,
    timeLogs: createTimeLogService(db, events),
    weekly: createWeeklyService(db),
    scheduled: createScheduledService(db, runs, attachments),
    chatTaskTodos: createChatTaskTodosService(db, runs),
    im,
    db,
    hub,
    events,
    runs,
    docs,
    routines,
    connections,
    serverUrl,
    messages,
    projects,
    chats,
    reads,
    files,
    attachments,
    deliverables,
    artifacts: createArtifactsService(db, events, live.all),
    bots,
    blueprints: createBlueprintService({ db, bots, events, models, scheduler, defaultTimezone }),
    hostBot,
    account,
    settings,
    joinKey,
    providers,
    retros: createRetrosService(db, events),
    machines,
    devices,
    deviceIdentity: devices.identity,
    persist,
    blockers: createBlockersService({ db, events }),
    cannedReplies: createCannedReplyService(db, events),
    skills,
    glossary,
    goals: createGoalService(db, events),
    tables,
    tags: createTagsService(db, events),
    milestones: createMilestonesService({ db, events }),
    requests: createRequestsService(db, events),
    nudges: createNudgesService({ db, events }),
    agendas: createAgendaService({ db, events, account }),
    todos: createTodosService({ db, events }),
    teamMemory,
    knowledge,
    bookmarks: createBookmarksService({ db, events }),
    bugs: createBugService(db, events),
    snippets: createSnippetsService({ db, events }),
    meetings: createMeetingsService(db),
  };

  const http = new Hono();
  http.get("/api/health", (c) => c.json({ ok: true }));
  const stream = streamHandler(models, hub.authorize, (token, call, digest, mime) => {
    const job = hub.jobByToken(token);
    return !!job && devices.claimComputerImage(job.id, call, digest, mime);
  });
  http.post("/api/stream", (c) => stream(c.req.raw));
  // 其余的 /api/* 都在这里，没有匹配的也由它返回 404，不会落到 main.ts 挂的网页上。
  http.route("/", createApi(deps));

  return {
    ...deps,
    models,
    authenticate: async (cookie) => {
      const session = await account.findSession(cookie);
      return session && { sessionId: session.id, member: session.member };
    },
    http,
  };
}

// 不用登录就能调的接口，只有这几个；其余的 /api/* 没登录一律 401。
const PUBLIC: [method: string, path: RegExp][] = [
  ["GET", /^\/api\/health$/],
  ["GET", /^\/api\/fill\/[\w-]+$/],
  ["POST", /^\/api\/fill\/[\w-]+$/],
  ["POST", /^\/api\/shared\/[\w-]+(?:\/request)?$/],
  // 模型转发给 runner 用，它自己用任务令牌鉴权（`core/llm/llm.ts`）。
  ["POST", /^\/api\/stream$/],
  // runner 交付成果、上传和取用技能、下载附件，用任务令牌鉴权（`core/http/runner-job.ts` 的 `runnerJob`）。
  ["GET", /^\/api\/runner\//],
  ["POST", /^\/api\/runner\//],
  ["PUT", /^\/api\/device-transfer\/[\w-]+$/],
  ["DELETE", /^\/api\/runner\/device-files\/[\w-]+$/],
  ["GET", /^\/api\/session$/],
  ["POST", /^\/api\/(setup|login|logout)$/],
  ["GET", /^\/api\/invites\/[^/]+$/],
  ["POST", /^\/api\/invites\/[^/]+\/accept$/],
  ["GET", /^\/api\/resets\/[^/]+$/],
  ["POST", /^\/api\/resets\/[^/]+\/accept$/],
];

/**
 * 创建网页用的全部 HTTP 接口：`/api/*`（路径里已经带 `/api`），例行任务 `/hook/:token` 和聊天软件 `/im-hook/:bot/:platform`。
 * 后两者由各自的处理函数校验调用方。接口的路径、请求体和响应体以 `@minibot/protocol/api` 里的 `Api` 为准。
 * `assemble` 建 `App.http` 时调用一次；测试要换几项依赖时用 `testing/app.ts` 的 `testDeps` 重新装配一套。
 *
 * - 每个 `/api/*` 请求先按 cookie 认登录会话，当前成员放进 `ApiEnv`；只有 `PUBLIC` 里的接口不用登录，其余的没登录一律 401。
 *   登录过的请求顺带把推断出的 server 地址告诉 `routines`（`noteServerUrl`）：Bot 建 webhook 时没有请求可以推断，用的是它。
 * - 出错的响应都是 `{ "error": "原因" }`，由 `core/http/errors.ts` 的 `handleError` 统一转换。没有匹配的 `/api/*` 返回 404。
 * - 加一类资源：照 `features/bots/` 写 routes、service、repository、presenter，在 `assemble` 里建好 service，
 *   在下面的 `routes` 里按 `createBotsRoutes(deps.bots)` 的样子加一项。新接口默认要登录，不用另外声明。
 *   `/api/runner/` 下的是 runner 用任务令牌调的，不要求登录，处理函数第一步用 `runnerJob` 认任务。
 * @param deps 装配好的全部模块，每个功能的 routes 只从里面取自己的 service
 */
function createApi(deps: Modules): Hono<ApiEnv> {
  const { account, routines, serverUrl } = deps;
  const api = new Hono<ApiEnv>();

  api.onError(handleError);

  api.use("/api/*", async (c, next) => {
    const session = await account.findSession(c.req.header("cookie"));
    c.set("member", session?.member);
    c.set("sessionId", session?.id);
    if (session?.renewed) setSessionCookie(c, session.token);
    if (session && !serverUrl)
      routines.noteServerUrl(resolveServerUrl(undefined, (name) => c.req.header(name)));
    const open = PUBLIC.some(([method, path]) => c.req.method === method && path.test(c.req.path));
    if (!session && !open) throw new AppError("unauthenticated", "请先登录");
    await next();
  });

  const routes = [
    createSessionRoutes(account),
    createCalendarRoutes(createCalendarService(deps.db)),
    createTimeLogRoutes(deps.timeLogs),
    createDocsRoutes(deps.docs),
    createHandoffsRoutes(deps.handoffs),
    createIntakeRoutes(createIntakeService(deps.db)),
    createReleaseRoutes(createReleaseService(deps.db)),
    createWeeklyRoutes(deps.weekly),
    createSearchRoutes(deps.db, deps.files),
    createSavedRoutes(createSavedService(deps.db, deps.docs)),
    createInvitesRoutes(account),
    createMembersRoutes(account),
    createRolesRoutes(createRolesService(deps.db, deps.events)),
    createApprovalsRoutes(deps.approvals),
    createPasswordRoutes(account),
    createRetrosRoutes(deps.retros),
    createMachinesRoutes(deps.machines),
    createDeviceRoutes(deps.devices, deps.hub, deps.serverUrl),
    createBotsRoutes(deps.bots),
    createProjectsRoutes(deps.projects),
    createBlueprintRoutes(deps.blueprints),
    createChatsRoutes(deps.chats),
    createChatTaskTodosRoutes(deps.chatTaskTodos),
    createKanbanTodosRoutes(
      createKanbanTodosService({
        db: deps.db,
        events: deps.events,
        dispatch: deps.runs.dispatch,
        markSent: deps.reads.markSent,
      }),
    ),
    createTeamSkillsRoutes(createTeamSkillsService(deps.db, deps.runs, deps.reads)),
    createTagsRoutes(deps.tags),
    createWorkflowRoutes(deps.workflows),
    createMessagesRoutes(deps.messages, deps.runs, deps.scheduled),
    createBookmarksRoutes(deps.bookmarks),
    createAnnouncementRoutes(createAnnouncementService(deps)),
    createGoalRoutes(deps.goals),
    createTablesRoutes(deps.tables),
    createIncidentsRoutes(createIncidentsService(deps)),
    createMilestonesRoutes(deps.milestones),
    createReleaseCheckRoutes(deps.db),
    createNudgesRoutes(deps.nudges),
    createAgendaRoutes(deps.agendas),
    createCannedReplyRoutes(deps.cannedReplies),
    createTodosRoutes(deps.todos),
    createTeamMemoryRoutes(deps.teamMemory),
    createKnowledgeRoutes(deps.knowledge),
    createGlossaryRoutes(deps.glossary),
    createDecisionsRoutes(deps.decisions),
    createBugRoutes(deps.bugs),
    createOncallRoutes(deps.oncall),
    createRequestsRoutes(deps.requests),
    createSnippetsRoutes(deps.snippets),
    createStandupsRoutes(deps.standups),
    createMeetingsRoutes(deps.meetings),
    createSettingsRoutes(deps.settings, deps.hub),
    createProvidersRoutes(deps.providers),
    createSprintsRoutes(deps.sprints),
    createRoutinesRoutes(deps.routines, deps.serverUrl),
    createDeliverablesRoutes(deps.deliverables, deps.hub),
    createFilesRoutes(deps.files),
    createArtifactsRoutes(deps.artifacts),
    createReadsRoutes(deps.reads),
    createPollsRoutes(createPollsService(deps.db, deps.messages)),
    createBlockersRoutes(deps.blockers),
    createReminderRoutes(createReminderService(deps.db)),
    createSkillsRoutes(deps.skills, deps.hub),
    createConnectionsRoutes(deps.connections),
    createImRoutes(deps.im),
    createDraftRoutes(deps.drafts),
    createUploadsRoutes(deps.attachments, deps.hub),
  ];
  for (const route of routes) api.route("/api", route);

  api.route("/", createImHooks(deps.im));
  api.route("/", createHookRoutes(deps.routines));

  api.all("/api/*", () => {
    throw new AppError("not-found", "没有这个接口");
  });

  return api;
}
