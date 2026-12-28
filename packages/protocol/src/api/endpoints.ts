/**
 * 网页 ↔ server 的全部 HTTP 接口：路径和方法集中写在 `Api`（JSON 接口）和 `RawApi`（文件的下载、预览和上传）里，
 * 一个键一个接口，两边都以它为准。各个请求体和响应体的类型在同目录按领域分的文件里。
 *
 * 全部接口通用的约定：
 * - 请求体和响应体都是 JSON。时间一律是毫秒时间戳。可选字段没有值时不出现在 JSON 里，不写 `null`；
 *   只有修改类的请求体用 `null` 表示「清空」（如把 Bot 的模型改回默认）。
 * - 出错时状态码不是 2xx，响应体是 `ApiError`，`error` 是一句可以直接显示给用户的中文。常用的状态码：
 *   400 请求体不对；401 没登录；404 没有这个资源；409 和现有数据冲突（重名、机器离线等）；410 邀请或重置链接已失效。
 * - 登录态是 HttpOnly 的 cookie，网页不用自己带；除 `Api` 里注明「不用登录」的接口外，没登录一律 401。
 * - 列表接口返回全量，不分页；只有对话里的消息分页。
 * - 几处上限的取值写在 `@minibot/protocol` 的常量里（`FILE_MAX_BYTES` 等），网页和 server 都从那里取：
 *   单个文件（成果、附件）最大 20 MB，一条消息最多 10 个附件，消息的文字最多 20000 个字符。
 */
import type { Poll, CreatePoll, PollAction } from "./polls.ts";
import type { TeamRole, RoleHandoff, RoleBody, HandoffBody } from "./roles.ts";
import type { Project, NewProject, ProjectChange, ProjectDetail } from "./projects.ts";
import type { Handoff, HandoffSummary, PublishHandoff } from "./handoffs.ts";
import type { CreateIncident, Incident, IncidentAction } from "./incidents.ts";
import type { SaveInput, SavedItem } from "./saved.ts";
import type {
  AccountBody,
  Availability,
  ChangePasswordBody,
  Invite,
  InviteStatus,
  LoginBody,
  Member,
  PasswordReset,
  ResetPasswordBody,
  ResetStatus,
  SessionState,
  SignedIn,
} from "./account.ts";
import type { CreateApproval, DecideApproval, TeamApproval } from "./approvals.ts";
import type { BlueprintApi } from "./blueprints.ts";
import type { Blocker, CreateBlocker, ResolveBlocker } from "./blockers.ts";
import type { GlobalSearchQuery, SearchResults } from "./search.ts";
import type { Bot, CreateBotBody, UpdateBotBody } from "./bots.ts";
import type {
  Chat,
  ChatImpact,
  Branch,
  OpenBranch,
  ResolveBranch,
  CreateChatBody,
  MarkReadBody,
  ReceiptBody,
  MessageReceipt,
  ReminderList,
  ReminderBody,
  ReadState,
  UnreadSummary,
  UpdateChatBody,
} from "./chats.ts";
import type { Connection, FillSecretBody } from "./connections.ts";
import type { DeviceApi } from "./devices.ts";
import type { ReleaseApi } from "./releases.ts";
import type { DocApi } from "./docs.ts";
import type { WeeklyDraft, WeeklyReport, WeeklySummary } from "./weekly.ts";
import type {
  Artifact,
  ArtifactProject,
  Deliverable,
  DeliverablesQuery,
  FileRef,
  FileUsage,
} from "./files.ts";
import type { Retro, NewRetro, RetroChange } from "./retros.ts";
import type { Machine, RenameMachineBody } from "./machines.ts";
import type {
  Message,
  MessagePage,
  MessageReference,
  SetPinBody,
  MessagesQuery,
  InboxItem,
  InboxUpdate,
  MessageSearchPage,
  ReviseMessageBody,
  EditMessageBody,
  ForwardMessageBody,
  ReactionBody,
  RetryMessageBody,
  SearchMessagesQuery,
  ScheduledMessage,
  SendMessageBody,
  Comparison,
  ComparisonBody,
} from "./messages.ts";
import type { Provider, StartLoginBody } from "./providers.ts";
import type { KanbanTodo, KanbanTodoBody } from "./kanbanTodos.ts";
import type { TimeLog, TimeLogBody } from "./time-logs.ts";
import type { OncallChange, OncallRoster } from "./oncall.ts";
import type { Sprint, SprintInput, SprintItemInput, SprintStatusChange } from "./sprints.ts";
import type { CalendarBody, CalendarRecord } from "./calendar.ts";
import type {
  Routine,
  TriggerResult,
  UpdateRoutineBody,
  CreateHook,
  HookFilter,
  HookEvent,
  HookResult,
} from "./routines.ts";
import type { StandupBody, StandupDay, StandupQuery } from "./standups.ts";
import type { Settings, UpdateSettingsBody } from "./settings.ts";
import type {
  DraftDecision,
  SkillDraft,
  Skill,
  SkillDetail,
  SkillFileContent,
  SkillFileQuery,
} from "./skills.ts";
import type { KnowledgeApi } from "./knowledge.ts";
import type { IntakeApi } from "./intake.ts";
import type { ImApi } from "./im.ts";
import type { Bookmark, BookmarkBody, CreateBookmarkBody } from "./bookmarks.ts";
import type { Term, TermInput } from "./glossary.ts";
import type { Announcement, AnnouncementDraft } from "./announcements.ts";
import type { Goal, GoalBody } from "./goals.ts";
import type { TeamSkill, TeamSkillBody, RunTeamSkillBody } from "./team-skills.ts";
import type { Decision, DecisionInput, DecisionDraft } from "./decisions.ts";
import type { SharedTable, TableChange, TableRecord } from "#common/tables.ts";
import type { Bug, CreateBug, UpdateBug } from "./bugs.ts";
import type { Milestone, MilestoneBody } from "./milestones.ts";
import type { ReleaseChange, ReleaseCheck } from "./release-checks.ts";
import type { PoolRequest, CreateRequest, UpdateRequest } from "./requests.ts";
import type { Snippet, CreateSnippetBody } from "./snippets.ts";
import type { Nudge, CreateNudgeBody } from "./nudges.ts";
import type { Agenda, AgendaChange, CreateAgenda } from "./agendas.ts";
import type { CreateMeeting, Meeting, MeetingSummary, ReviewMeeting } from "./meetings.ts";
import type { CannedReply, CannedReplyBody } from "./canned-replies.ts";
import type { TeamTodo, SubtaskBody, SubtaskPatch } from "./todos.ts";
import type { TeamMemory } from "./team-memory.ts";

/** 出错时的响应体。 */
export type ApiError = { error: string };

/** 不需要返回内容的操作成功时的响应体。 */
export type Ok = { ok: true };

type ExtensionApi = import("./chatTaskTodos.ts").ChatTaskTodoApi &
  ReleaseApi &
  BlueprintApi &
  import("./drafts.ts").DraftApi &
  IntakeApi & {
    "GET /api/tags": { response: import("./tags.ts").TagLibrary };
    "POST /api/tags": { body: import("./tags.ts").TagChange; response: Ok };
  } & KnowledgeApi & {
    "GET /api/calendar": { response: CalendarRecord[] };
    "POST /api/calendar": { body: CalendarBody; response: CalendarRecord };
    "PATCH /api/calendar/:id": { body: Pick<CalendarRecord, "done">; response: CalendarRecord };
  } & ImApi &
  DocApi;

/**
 * v1 的全部 HTTP 接口：键是「方法 路径」，`body` 是请求体（没有这个字段就是不带请求体），`query` 是查询参数，
 * `response` 是成功时的响应体。成功一律 200。路径里 `:xxx` 是对应资源的 id。
 * 除注明「不用登录」的以外都要登录。模型转发 `POST /api/stream` 给 runner 用，格式由 pi 决定，不在这里。
 */
export type Api = ExtensionApi &
  import("./workflows.ts").WorkflowApi &
  DeviceApi & {
    "GET /api/team-skills": { response: TeamSkill[] };
    "POST /api/team-skills": { body: TeamSkillBody; response: { id: string } };
    "PUT /api/team-skills/:id": { body: TeamSkillBody; response: { id: string } };
    "POST /api/team-skills/:id/run": { body: RunTeamSkillBody; response: { messageId: string } };
    /** 只列出当前成员发起或负责处理的审批。 */
    "GET /api/approvals": { response: TeamApproval[] };
    /** 发起后由指定成员决定。 */
    "POST /api/approvals": { body: CreateApproval; response: Ok };
    /** 只接受待审批事项。 */
    "POST /api/approvals/:id/decision": { body: DecideApproval; response: Ok };
    "GET /api/sprints": { response: Sprint[] };
    "POST /api/sprints": { body: SprintInput; response: { id: string } };
    "POST /api/sprint-items": { body: SprintItemInput; response: Ok };
    "PATCH /api/sprint-items": { body: SprintStatusChange; response: Ok };
    "GET /api/saved": { response: SavedItem[] };
    "POST /api/saved": { body: SaveInput; response: Ok };
    "PATCH /api/saved/:id": { body: { done: boolean }; response: Ok };
    "DELETE /api/saved/:id": { response: Ok };
    /** 不用登录。server 是否在运行。 */
    "GET /api/health": { response: Ok };

    /** 不用登录。网页打开时先调它，决定显示首次访问流程、登录页还是正常页面。 */
    "GET /api/session": { response: SessionState };
    /** 不用登录。创建第一个账号并登录。已经有账号时 409。 */
    "POST /api/setup": { body: AccountBody; response: SignedIn };
    /** 不用登录。邮箱或密码不对时 401，不区分是哪一个不对。 */
    "POST /api/login": { body: LoginBody; response: SignedIn };
    /** 不用登录。让当前的登录会话失效并清掉 cookie；本来就没登录也返回成功。 */
    "POST /api/logout": { response: Ok };
    /** 分工目录包含未填写的成员和 Bot。 */
    "GET /api/roles": { response: TeamRole[] };
    "PUT /api/roles/:kind/:id": { body: RoleBody; response: Ok };
    "GET /api/role-handoffs": { response: RoleHandoff[] };
    "POST /api/role-handoffs": { body: HandoffBody; response: Ok };
    "DELETE /api/role-handoffs/:id": { response: Ok };
    "GET /api/standups": { query: StandupQuery; response: StandupDay };
    "PUT /api/standups": { body: StandupBody; response: Ok };
    "GET /api/nudges": { response: Nudge[] };
    "POST /api/nudges": { body: CreateNudgeBody; response: Ok };
    "POST /api/nudges/:id/handle": { response: Ok };
    "DELETE /api/nudges/:id": { response: Ok };
    /** 团队看板按建立时间倒序。 */
    "GET /api/kanban-todos": { response: KanbanTodo[] };
    "POST /api/kanban-todos": { body: KanbanTodoBody; response: KanbanTodo };
    "PATCH /api/kanban-todos/:id": { body: Pick<KanbanTodoBody, "status">; response: KanbanTodo };
    "PUT /api/kanban-todos/:id": { body: KanbanTodoBody; response: KanbanTodo };
    "POST /api/kanban-todos/:id/dispatch": { body: { botId: string }; response: KanbanTodo };
    /** 团队共用，写入后广播 changed: todos。 */
    "GET /api/todos": { response: TeamTodo[] };
    "POST /api/todos": { body: Pick<TeamTodo, "title">; response: { id: string } };
    "POST /api/todos/:id/subtasks": { body: SubtaskBody; response: { id: string } };
    "PATCH /api/subtasks/:id": { body: SubtaskPatch; response: Ok };
    "DELETE /api/subtasks/:id": { response: Ok };
    /** 成员列表，按加入的先后排。 */
    "GET /api/blockers": { response: Blocker[] };
    "POST /api/blockers": { body: CreateBlocker; response: Ok };
    "POST /api/blockers/:id/resolve": { body: ResolveBlocker; response: Ok };
    "GET /api/members": { response: Member[] };
    "PUT /api/members/me/availability": { body: Availability; response: Ok };
    /** 全团队工时，日期倒序。 */
    "GET /api/time-logs": { response: TimeLog[] };
    /** 以当前成员身份记录工时。 */
    "POST /api/time-logs": { body: TimeLogBody; response: Ok };
    /** 只能修改自己的工时。 */
    "PUT /api/time-logs/:id": { body: TimeLogBody; response: Ok };
    /** 只能删除自己的工时。 */
    "DELETE /api/time-logs/:id": { response: Ok };
    /** 生成一条邀请。 */
    "POST /api/invites": { response: Invite };
    /** 不用登录。邀请页打开时调它；邀请不存在、用过、过期都是 200 加 `valid: false`。 */
    "GET /api/invites/:token": { response: InviteStatus };
    /** 不用登录。用邀请注册并登录。邀请不能用时 410；邮箱已经注册过时 409，这时邀请还能再用。 */
    "POST /api/invites/:token/accept": { body: AccountBody; response: SignedIn };
    /**
     * 改自己的密码。现在的密码不对时 400（原因里写明）。成功后这个成员别的登录会话全部失效（它们的 `/ws` 也断开），
     * 当前这个保留；别人给他生成的、还没用过的重置链接一并作废。
     */
    "POST /api/password": { body: ChangePasswordBody; response: Ok };
    /**
     * 移除一个成员（PRD A-2：任何成员都可以）：账号删除，他的登录会话立即失效、`/ws` 断开；他生成的、还没用过的邀请和重置链接作废。
     * 他在对话里说过的话留着。不能移除自己，409；没有这个成员时 404。成功后发 `changed: members`。
     */
    "DELETE /api/members/:id": { response: Ok };
    /** 给别的成员生成一条重置链接（找回密码）。给自己生成时 409（改自己的密码用 `POST /api/password`）；没有这个成员时 404。 */
    "POST /api/members/:id/reset": { response: PasswordReset };
    /** 不用登录。重置页打开时调它；链接不存在、用过、过期、被作废都是 200 加 `valid: false`。 */
    "GET /api/resets/:token": { response: ResetStatus };
    /**
     * 不用登录。用重置链接设新密码并登录。链接不能用时 410。成功后这个成员原有的登录会话全部失效（`/ws` 断开），
     * 只剩这次新开的。两个请求同时用同一条链接时只有一个成功。
     */
    "POST /api/resets/:token/accept": { body: ResetPasswordBody; response: SignedIn };

    "GET /api/retros": { response: Retro[] };
    "POST /api/retros": { body: NewRetro; response: Retro };
    "PATCH /api/retros/:id": { body: RetroChange; response: Retro };
    /** 工作环境及待确认的旧机器，主机排第一。个人和共享设备不在此列。 */
    "GET /api/machines": { response: Machine[] };
    /** 改名。 */
    "PATCH /api/machines/:id": { body: RenameMachineBody; response: Machine };
    /**
     * 移除远端工作环境，撤销相关设备授权。原 Bot 待确认，对话、记忆、例行任务、成果、技能、连接都保留。
     * 机器上执行中的任务标成失败。主机不能移除，409。成功后发 `changed: machines`，有 Bot 被影响时还有 `changed: bots`。
     */
    "DELETE /api/machines/:id": { response: Ok };

    /** Bot 列表，按新建的先后排。 */
    "GET /api/bots": { response: Bot[] };
    /** 新建 Bot 和自己的对话。省略 `machineId` 时分配默认环境，显式传入时只接受已登记的环境。重名返回 409。 */
    "POST /api/bots": { body: CreateBotBody; response: Bot };
    /**
     * 编辑 Bot。目标环境不存在时返回 404，重名或任务中更换工作环境时返回 409，其他字段也不改。
     * 更换后保留对话、记忆、例行任务、技能、连接和成果。原环境的工作文件和会话不随迁，设备权限需要重新授予。
     */
    "PATCH /api/bots/:id": { body: UpdateBotBody; response: Bot };
    /** 先停止正在执行的任务，再删除 Bot、它自己的对话、例行任务、技能和连接。已交付的成果和群聊里的发言保留。 */
    "DELETE /api/bots/:id": { response: Ok };

    /** 对话列表：每个 Bot 自己的对话和全部群聊，带当前成员的未读状态（D3）。 */
    "GET /api/projects": { response: Project[] };
    "POST /api/projects": { body: NewProject; response: Project };
    "GET /api/projects/:id": { response: ProjectDetail };
    "PATCH /api/projects/:id": { body: ProjectChange; response: Ok };
    "GET /api/chats/:id/branches": { response: Branch[] };
    "POST /api/chats/:id/branches": { body: OpenBranch; response: Branch };
    "PATCH /api/branches/:id": { body: ResolveBranch; response: Ok };
    "POST /api/branches/:id/conclusion": { body: MarkReadBody; response: Message };
    "GET /api/chats": { response: Chat[] };
    /** 当前成员的提醒，包括已到期但还没确认的消息。 */
    "GET /api/reminders": { response: ReminderList };
    /** 设置或更改本人对这条消息的提醒。 */
    "PUT /api/reminders/:id": { body: ReminderBody; response: Ok };
    /** 取消或确认本人对这条消息的提醒。 */
    "DELETE /api/reminders/:id": { response: Ok };
    /**
     * 标记已读（D3）：当前成员把这条对话读到 `messageId` 那条（含）。只会往后推，比已经读到的更早时什么都不改、照样成功。
     * 没有这个对话 404；`messageId` 不是这个对话里的消息 400。成功后给这个成员的全部连接发 `read` 事件，响应是新的未读状态。
     */
    "GET /api/chats/:id/unread": { response: UnreadSummary };
    "POST /api/chats/:id/read": { body: MarkReadBody; response: ReadState };
    /** 只返回当前成员可见的选择和名单。 */
    "GET /api/chats/:id/polls": { response: Poll[] };
    /** 在群聊里同时发布通知。 */
    "POST /api/chats/:id/polls": { body: CreatePoll; response: Poll };
    /** 改票、结束或写回最终结果。 */
    "POST /api/chats/:id/polls/action": { body: PollAction; response: Poll };
    "GET /api/chats/:id/receipts": { response: MessageReceipt[] };
    "POST /api/chats/:id/receipts": { body: ReceiptBody; response: Ok };
    /** 建一个群聊。 */
    "POST /api/chats": { body: CreateChatBody; response: Chat };
    /** 编辑群聊名称、成员和默认负责人。没有这个对话时 404；是 Bot 自己的对话时 409。成功后发 `changed: chats`。 */
    "PATCH /api/chats/:id": { body: UpdateChatBody; response: Chat };
    /** 删除群聊会一起删掉什么，确认弹窗用。没有这个对话时 404；是 Bot 自己的对话时 409。 */
    "GET /api/chats/:id/impact": { response: ChatImpact };
    /**
     * 删除一个群聊，连同里面的全部消息和把结果发到这里的例行任务；在这里执行中的任务先停止。任何成员都可以。
     * Bot 自己的对话不能删（它跟着 Bot 走），409；没有这个对话时 404。成功后发 `changed: chats`，有例行任务被删时还有 `changed: routines`。
     */
    "DELETE /api/chats/:id": { response: Ok };
    /** 登录成员可见的跨类型搜索。 */
    "GET /api/search": { query: GlobalSearchQuery; response: SearchResults };
    /** 全团队或单个对话中的消息正文搜索。 */
    "GET /api/inbox": { response: InboxItem[] };
    "POST /api/inbox/:id": { body: InboxUpdate; response: Ok };
    "GET /api/chats/search": { query: SearchMessagesQuery; response: MessageSearchPage };
    /** 分页取一个对话里的消息。 */
    "GET /api/chats/:id/pins": { response: MessageReference[] };
    "POST /api/chats/:id/pins": { body: SetPinBody; response: Ok };
    "GET /api/chats/:id/messages": { query: MessagesQuery; response: MessagePage };
    "GET /api/chats/:id/comparison": { response: Comparison | null };
    "POST /api/chats/:id/comparison": { body: ComparisonBody; response: Comparison };
    /**
     * 发一条消息，返回存下来的这条消息。被唤醒的 Bot 的回复随后从 `/ws` 来；
     * Bot 正在这个对话里执行时，这条消息算插话，不会有新的回复（PRD C-4）。
     * 附件（D7）：超过 10 个、有不认识的 id、某个 id 已经用在别的消息里时 400，消息不存。发消息的人自己读到了这条（D3）。
     */
    "GET /api/scheduled-messages": { response: ScheduledMessage[] };
    "POST /api/chats/:id/scheduled-messages": {
      body: Pick<ScheduledMessage, "sendAt" | "body">;
      response: Ok;
    };
    "PATCH /api/scheduled-messages/:id": { body: Pick<ScheduledMessage, "sendAt">; response: Ok };
    "DELETE /api/scheduled-messages/:id": { response: Ok };
    "POST /api/chats/:id/messages": { body: SendMessageBody; response: Message };

    /** 在原回复上重试。任务已更换、正在执行或需要核对操作结果时返回 409。 */
    "PATCH /api/messages/:id": { body: ReviseMessageBody | EditMessageBody; response: Message };
    "DELETE /api/messages/:id": { response: Message };
    "POST /api/messages/:id/forward": { body: ForwardMessageBody; response: Message[] };
    "POST /api/messages/:id/reaction": { body: ReactionBody; response: Ok };
    "POST /api/messages/:id/retry": { body: RetryMessageBody; response: Ok };

    /** 停止一次任务，任何成员都可以（PRD C-5）。任务已经结束时也返回成功。 */
    "POST /api/runs/:id/stop": { response: Ok };

    /** 按团队日期列出全部班次。 */
    "GET /api/oncall": { response: OncallRoster };
    "POST /api/oncall": { body: OncallChange; response: Ok };
    /** 一个 Bot 名下的例行任务，按创建的先后排。 */
    "GET /api/bots/:id/routines": { response: Routine[] };
    /** 启用或停用。 */
    "PATCH /api/routines/:id": { body: UpdateRoutineBody; response: Routine };
    /** 删除。 */
    "DELETE /api/routines/:id": { response: Ok };
    /** 立即触发一次，和到点触发一样，只是那条指令的作者里 `via` 是 `manual`。停用的也可以触发。 */
    "POST /api/routines/:id/trigger": { response: TriggerResult };
    "GET /api/triggers": { response: Routine[] };
    "POST /api/triggers": { body: CreateHook; response: Routine };
    "PATCH /api/triggers/:id": { body: { filter: HookFilter }; response: Routine };
    "GET /api/triggers/:id/events": { response: HookEvent[] };
    "POST /api/trigger-events/:id/replay": { response: HookResult };

    "GET /api/bookmarks": { response: Bookmark[] };
    "POST /api/bookmarks": { body: CreateBookmarkBody; response: { id: string } };
    "PUT /api/bookmarks/:id": { body: BookmarkBody; response: Ok };
    "DELETE /api/bookmarks/:id": { response: Ok };
    "GET /api/glossary": { response: Term[] };
    "POST /api/glossary": { body: TermInput; response: Term };
    "PATCH /api/glossary/:id": { body: TermInput; response: Term };
    "DELETE /api/glossary/:id": { response: Ok };
    "GET /api/announcements": { response: Announcement[] };
    "POST /api/announcements": { body: AnnouncementDraft; response: Ok };
    "PATCH /api/announcements/:id": { body: AnnouncementDraft; response: Ok };
    "POST /api/announcements/:id/read": { body: { version: number }; response: Ok };
    "POST /api/announcements/:id/archive": { response: Ok };
    "GET /api/goals": { response: Goal[] };
    "POST /api/goals": { body: GoalBody; response: Goal };
    "PATCH /api/goals/:id": { body: GoalBody & { version: number }; response: Goal };
    "DELETE /api/goals/:id": { response: Ok };
    /** 全团队共享表和记录。 */
    "GET /api/tables": { response: SharedTable[] };
    /** 仅返回本次写入的行，建表和添加列时为空数组。 */
    "POST /api/tables": { body: TableChange; response: TableRecord[] };

    /** 团队共享，按目标日期升序返回。 */
    "GET /api/milestones": { response: Milestone[] };
    "POST /api/milestones": { body: MilestoneBody; response: Milestone };
    "PUT /api/milestones/:id": { body: MilestoneBody; response: Milestone };
    "DELETE /api/milestones/:id": { response: Ok };
    "GET /api/release-checks": { response: ReleaseCheck[] };
    "POST /api/release-checks": { body: ReleaseChange; response: ReleaseCheck };
    "GET /api/requests": { response: PoolRequest[] };
    "POST /api/requests": { body: CreateRequest; response: PoolRequest };
    "PATCH /api/requests/:id": { body: UpdateRequest; response: PoolRequest };
    "GET /api/snippets": { response: Snippet[] };
    "POST /api/snippets": { body: CreateSnippetBody; response: Ok };
    "PUT /api/snippets/:id": { body: Omit<CreateSnippetBody, "messageId">; response: Ok };
    "DELETE /api/snippets/:id": { response: Ok };

    "GET /api/agendas": { response: Agenda[] };
    "POST /api/agendas": { body: CreateAgenda; response: Agenda };
    "PATCH /api/agendas/:id": { body: AgendaChange; response: Agenda };
    /** 全团队的会议历史和已确认的决定、待办。 */
    "GET /api/meetings": { response: MeetingSummary[] };
    "POST /api/meetings": { body: CreateMeeting; response: Meeting };
    "GET /api/meetings/:id": { response: Meeting };
    "PATCH /api/meetings/:id": { body: ReviewMeeting; response: Meeting };

    /** 常用回复由团队成员共同维护。 */
    "GET /api/canned-replies": { response: CannedReply[] };
    "POST /api/canned-replies": { body: CannedReplyBody; response: CannedReply };
    "PUT /api/canned-replies/:id": { body: CannedReplyBody; response: CannedReply };
    "DELETE /api/canned-replies/:id": { response: Ok };

    /** 读团队记忆（D6：只读，由 Bot 用 `team_memory` 工具改）。 */
    "GET /api/incidents": { response: Incident[] };
    "POST /api/incidents": { body: CreateIncident; response: Incident };
    "POST /api/incidents/:id/actions": { body: IncidentAction; response: Incident };
    "GET /api/memory": { response: TeamMemory };
    "GET /api/decisions": { response: Decision[] };
    "GET /api/decisions/draft/:id": { response: DecisionDraft };
    "POST /api/decisions": { body: DecisionInput; response: Ok };
    "POST /api/decisions/:id/replace": { body: { replacedBy: string }; response: Ok };
    "GET /api/bugs": { response: Bug[] };
    "POST /api/bugs": { body: CreateBug; response: Ok };
    "PATCH /api/bugs/:id": { body: UpdateBug; response: Ok };

    "GET /api/artifacts": { response: Artifact[] };
    "PUT /api/artifacts/project": { body: ArtifactProject; response: Ok };
    /** 交接包详情按新到旧返回最近两版。 */
    "GET /api/handoffs": { response: HandoffSummary[] };
    "GET /api/handoffs/:id": { response: Handoff[] };
    "POST /api/handoffs": { body: PublishHandoff; response: Handoff };
    /**
     * D2：全团队的成果，最新的在前。分页见 `DeliverablesQuery`：写了 `limit` 时最多返回这么多，返回的不足 `limit` 份就是取完了。
     * `before` 不是现有成果的 id 时 400。
     */
    "GET /api/deliverables": { query: DeliverablesQuery; response: Deliverable[] };
    "GET /api/weekly": { response: WeeklySummary[] };
    "GET /api/weekly/:id": { response: WeeklyReport };
    "POST /api/weekly/draft": { body: Pick<WeeklyDraft, "start">; response: WeeklyDraft };
    "POST /api/weekly": { body: WeeklyDraft; response: WeeklyReport };

    /** D2：一个 Bot 交付过的成果。只搜索文件名和说明，分页同团队资料库，没有这个 Bot 时 404。 */
    "GET /api/bots/:id/deliverables": { query: DeliverablesQuery; response: Deliverable[] };
    /**
     * D2：删除一份成果，连同 server 上存的文件。对话里那张卡片改成「已删除」（`part` 事件）。没有时 404。
     * 成功后发 `changed: deliverables`。
     */
    "DELETE /api/deliverables/:id": { response: Ok };
    /** D2：server 上存着的文件一共占多大（PRD F-1，设置页的「团队」里显示）。 */
    "GET /api/files/usage": { response: FileUsage };

    /** D4：全部技能（团队共享的和各个 Bot 自己的），先团队共享的，再按 Bot 新建的先后，同一归属内按名称排。 */
    "GET /api/skills": { response: Skill[] };
    /** 技能草案限发起成员核对，查看时返回同名技能当前版本。 */
    "GET /api/skill-drafts/:id": { response: SkillDraft };
    /** 成员在对话里保存、放弃或撤销一份草案。 */
    "POST /api/skill-drafts/:id": { body: DraftDecision; response: SkillDraft };
    /** D4：一条技能的详情。没有时 404。 */
    "GET /api/skills/:id": { response: SkillDetail };
    /** D4：技能里一个文件的内容。没有这条技能或这个文件时 404。 */
    "GET /api/skills/:id/file": { query: SkillFileQuery; response: SkillFileContent };

    /** D5：全部连接，排法同技能。 */
    "GET /api/connections": { response: Connection[] };
    /**
     * D5：成员填一条凭证（连接上唯一的写接口）。值只存在 server 上，不进对话记录、不进模型的上下文、不到机器上。
     * 没有这条连接 404；它的设置里没有引用这个名称 404；值是空的或超过 10000 个字符 400。已经填过的直接换成新的。
     * 成功后：引用它的、还在等的凭证卡片都改成 `filled`（`part` 事件）；server 随即去连这条连接，连的结果以这个 Bot 的名义
     * 在最近那张卡片所在的对话里发一条 `secret-filled` 消息（`message` 事件），不唤醒 Bot；发 `changed: connections`。
     * 响应在存下之后就返回，不等连接的结果。
     */
    "PUT /api/connections/:id/secrets/:name": { body: FillSecretBody; response: Ok };

    /** 读设置。 */
    "GET /api/settings": { response: Settings };
    /** 改默认模型或默认时区。模型不在可用的模型里、时区不是合法的 IANA 时区名时 400。 */
    "PATCH /api/settings": { body: UpdateSettingsBody; response: Settings };
    /**
     * 兼容旧客户端轮换团队加入密钥，不改变现有工作环境的凭证，也不授予工作环境或设备权限。
     * 加入密钥来自环境变量 `MINIBOT_JOIN_KEY` 时返回 409。
     * 成功后发 `changed: settings`。
     */
    "POST /api/settings/join-key": { response: Settings };

    /** pi 支持的全部 provider 和各自是否已接入。 */
    "GET /api/providers": { response: Provider[] };
    /** 开始接入一个 provider。立即返回，过程中的每一步从 `/ws` 的 `login` 事件来。 */
    "POST /api/providers/:id/login": { body: StartLoginBody; response: Ok };
    /** 退出一个 provider：删掉 server 上它的凭证。默认模型是它的模型时，默认模型一并清空。 */
    "POST /api/providers/:id/logout": { response: Ok };
  };

/**
 * 不是 JSON 的 HTTP 接口：文件的下载、预览和上传（D2、D7）。网页不经 `lib/api.ts` 的 `api()`，下载和预览直接把地址放进
 * `<a href>`、`<img src>`；上传用 `XMLHttpRequest`（要显示进度时）或 `fetch`。都要登录，出错时响应体仍是 `ApiError`。
 */
export type RawApi = {
  /**
   * 下载或预览一个文件（成果或附件）。响应体是文件内容，`Content-Type` 是 `FileRef.mime`（文本类加 `; charset=utf-8`）。
   * 不带 `inline` 时是下载（`Content-Disposition: attachment`，文件名是 `FileRef.name`）。`inline=1` 请求预览。
   * 文字预览按纯文本返回，.mdoc 和不能预览的文件仍返回原始附件。
   * 没有这个文件（从没有过、成果被删了、消息被删了）时 404。
   */
  "GET /api/files/:id": { query: { inline?: "1" } };
  /**
   * 上传一个附件（D7），之后在 `SendMessageBody.attachments` 里用它的 id。请求体是文件的原始内容（不是 multipart）；
   * `Content-Type` 是文件的类型（浏览器给的，没有时写 `application/octet-stream`）；文件名放在请求头 `X-File-Name`，
   * 用 `encodeURIComponent` 编码，1～255 个字符。响应是 JSON 的 `FileRef`。
   * 超过 20 MB 时 413（不存）；没有文件名 400。上传了但 24 小时内没有用在消息里的会被删掉。
   */
  "POST /api/uploads": { response: FileRef };
};

/** 某个接口成功时的响应体类型，如 `ApiResponse<"GET /api/session">`。 */
export type ApiResponse<K extends keyof Api> = Api[K]["response"];

/** 某个接口的请求体类型；这个接口不带请求体时是 `undefined`。 */
export type ApiBody<K extends keyof Api> = Api[K] extends { body: infer B } ? B : undefined;
