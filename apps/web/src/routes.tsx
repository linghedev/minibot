/** 路由表：全站有哪些页面、地址是什么，只在这一个文件里定义（页面结构见 PRD 4.8 节）。 */
import { SavedView } from "#views/saved.tsx";
import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { Loading, NotFound } from "#components/layout/layout.tsx";
import { movedPages } from "#components/layout/moved-pages.tsx";
import { SETTINGS_SECTIONS, settingsRoute } from "#lib/paths.ts";
import { KnowledgePage } from "#pages/knowledge.tsx";
import { CalendarPage } from "#pages/calendar.tsx";
import { BookmarksPage } from "#pages/bookmarks.tsx";
import { GlossaryPage } from "#pages/glossary.tsx";
import { AnnouncementsPage } from "#pages/announcements.tsx";
import { RolesPage } from "#pages/roles.tsx";
import { TeamSkillsPage } from "#pages/team-skills.tsx";
import { ApprovalsPage } from "#pages/approvals.tsx";
import { DecisionsPage } from "#pages/decisions.tsx";
import { ArtifactsPage } from "#pages/artifacts.tsx";
import { ProjectPage, ProjectsPage } from "#pages/projects.tsx";
import { HandoffsPage } from "#pages/handoffs.tsx";
import { TablesPage } from "#pages/tables.tsx";
import { BoardPage } from "#pages/board.tsx";
import { DraftsPage } from "#pages/drafts.tsx";
import { BlockersPage } from "#pages/blockers.tsx";
import { BugsPage } from "#pages/bugs.tsx";
import { IncidentsPage } from "#pages/incidents.tsx";
import { ReleaseChecksPage } from "#pages/release-checks.tsx";
import { ReleasesPage } from "#pages/releases.tsx";
import { RequestsPage } from "#pages/requests.tsx";
import { SprintsPage } from "#pages/sprints.tsx";
import { SnippetsPage } from "#pages/snippets.tsx";
import { StandupsPage } from "#pages/standups.tsx";
import { MeetingsPage } from "#pages/meetings.tsx";
import { InboxPage } from "#pages/inbox.tsx";
import { TimeLogsPage } from "#pages/time-logs.tsx";
import { WeeklyPage } from "#pages/weekly.tsx";
import { ChatTaskTodosPage } from "#pages/chatTaskTodos.tsx";
import { TaskBoardPage } from "#pages/taskBoard.tsx";
import { TodosPage } from "#pages/todos.tsx";
import { LibraryPage } from "#pages/library.tsx";
import { TeamPage } from "#pages/team.tsx";
import { BotPage } from "#pages/bot.tsx";
import { ChatPage } from "#pages/chat.tsx";
import { Gate } from "#pages/auth/gate.tsx";
import { FormsPage, FillPage, ResultsPage } from "#pages/intake.tsx";
import { HomePage } from "#pages/home.tsx";
import { InvitePage } from "#pages/auth/invite.tsx";
import { GoalsPage } from "#pages/goals.tsx";
import { BlueprintsPage } from "#pages/blueprints.tsx";
import { TriggersPage } from "#pages/triggers.tsx";
import { MilestonesPage } from "#pages/milestones.tsx";
import { OncallPage } from "#pages/oncall.tsx";
import { RetrosPage } from "#pages/retros.tsx";
import { NudgesPage } from "#pages/nudges.tsx";
import { AgendasPage } from "#pages/agendas.tsx";
import { DevicesPage } from "#pages/devices.tsx";
import { ResetPage } from "#pages/auth/reset.tsx";
import { SettingsPage } from "#pages/settings.tsx";
import { SetupPage } from "#pages/auth/setup.tsx";

// 设计稿的代码和假数据单独打包，打开 /design 时才加载。它下面的地址在 design/app.tsx 里，和正式地址一一对应。
const DesignApp = lazy(() => import("#design/app.tsx"));

/**
 * 全站的路由。地址里的 `botId`、`chatId` 是 server 给的 id，不是名称（名称可以改）。
 * `Gate` 下面的页面都要登录：没登录时 `Gate` 在原地显示登录页。`/setup`、`/invite/:token` 和 `/reset/:token`（找回密码）
 * 不在外框里，自己判断登录状态。
 */
export const router = createBrowserRouter([
  {
    element: <Gate />,
    children: [
      { index: true, element: <HomePage /> },
      // 没登录时这里显示的是登录页（由 Gate 给）；已经登录的人打开它，直接去首页。
      { path: "login", element: <Navigate to="/" replace /> },
      { path: "bots/:botId", element: <BotPage tab="chat" /> },
      { path: "bots/:botId/details", element: <BotPage tab="details" /> },
      { path: "bots/:botId/routines", element: <BotPage tab="routines" /> },
      { path: "bots/:botId/library", element: <BotPage tab="library" /> },
      { path: "bots/:botId/settings", element: <BotPage tab="settings" /> },
      { path: "chats/:chatId", element: <ChatPage /> },
      { path: "announcements", element: <AnnouncementsPage /> },
      { path: "goals", element: <GoalsPage /> },
      { path: "blueprints", element: <BlueprintsPage /> },
      { path: "triggers", element: <TriggersPage /> },
      { path: "milestones", element: <MilestonesPage /> },
      { path: "oncall", element: <OncallPage /> },
      { path: "retros/:retroId?", element: <RetrosPage /> },
      { path: "nudges", element: <NudgesPage /> },
      { path: "agendas", element: <AgendasPage /> },
      { path: "inbox", element: <InboxPage /> },
      { path: "devices", element: <DevicesPage /> },
      { path: "knowledge", element: <KnowledgePage /> },
      { path: "calendar", element: <CalendarPage /> },
      { path: "bookmarks", element: <BookmarksPage /> },
      { path: "glossary", element: <GlossaryPage /> },
      { path: "roles", element: <RolesPage /> },
      { path: "team-skills", element: <TeamSkillsPage /> },
      { path: "approvals", element: <ApprovalsPage /> },
      { path: "decisions", element: <DecisionsPage /> },
      { path: "artifacts", element: <ArtifactsPage /> },
      { path: "projects", element: <ProjectsPage /> },
      { path: "projects/:id", element: <ProjectPage /> },
      { path: "library/handoffs/:id?", element: <HandoffsPage /> },
      { path: "tables", element: <TablesPage /> },
      { path: "board", element: <BoardPage /> },
      { path: "drafts", element: <DraftsPage /> },
      { path: "forms", element: <FormsPage /> },
      { path: "forms/:id", element: <ResultsPage /> },
      { path: "blockers", element: <BlockersPage /> },
      { path: "incidents", element: <IncidentsPage /> },
      { path: "release-checks", element: <ReleaseChecksPage /> },
      { path: "requests", element: <RequestsPage /> },
      { path: "sprints", element: <SprintsPage /> },
      { path: "snippets", element: <SnippetsPage /> },
      { path: "standups", element: <StandupsPage /> },
      { path: "meetings/:id?", element: <MeetingsPage /> },
      { path: "time-logs", element: <TimeLogsPage /> },
      { path: "weekly/:reportId?", element: <WeeklyPage /> },
      { path: "saved", element: <SavedView /> },
      { path: "chat-todos", element: <ChatTaskTodosPage /> },
      { path: "todo-board", element: <TaskBoardPage /> },
      { path: "todos", element: <TodosPage /> },
      { path: "library", element: <LibraryPage /> },
      { path: "bugs", element: <BugsPage /> },
      { path: "releases/:releaseId?", element: <ReleasesPage /> },
      {
        path: "docs/:docId",
        HydrateFallback: Loading,
        lazy: async () => ({ Component: (await import("#pages/doc.tsx")).DocPage }),
      },
      ...SETTINGS_SECTIONS.map((section) => ({
        path: settingsRoute(section),
        element: <SettingsPage key={section} section={section} />,
      })),
      { path: "settings/team/memory", element: <TeamPage section="memory" /> },
      { path: "settings/team/skills/:skillId?", element: <TeamPage section="skills" /> },
      { path: "settings/team/connections", element: <TeamPage section="connections" /> },
      ...movedPages,
      { path: "*", element: <NotFound what="页面" /> },
    ],
  },
  {
    path: "share/:token",
    HydrateFallback: Loading,
    lazy: async () => ({ Component: (await import("#pages/doc.tsx")).SharedDocPage }),
  },
  { path: "fill/:id", element: <FillPage /> },
  { path: "setup", element: <SetupPage /> },
  { path: "invite/:token", element: <InvitePage /> },
  { path: "reset/:token", element: <ResetPage /> },
  {
    path: "design/*",
    element: (
      <Suspense>
        <DesignApp />
      </Suspense>
    ),
  },
]);
