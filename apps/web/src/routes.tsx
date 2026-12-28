/** 路由表：全站有哪些页面、地址是什么，只在这一个文件里定义（页面结构见 PRD 4.8 节）。 */
import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { Loading, NotFound } from "#components/layout/layout.tsx";
import { movedPages } from "#components/layout/moved-pages.tsx";
import { SETTINGS_SECTIONS, settingsRoute } from "#lib/paths.ts";
import { LibraryPage } from "#pages/library.tsx";
import { TeamPage } from "#pages/team.tsx";
import { BotPage } from "#pages/bot.tsx";
import { ChatPage } from "#pages/chat.tsx";
import { Gate } from "#pages/auth/gate.tsx";
import { HomePage } from "#pages/home.tsx";
import { InvitePage } from "#pages/auth/invite.tsx";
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
      { path: "devices", element: <DevicesPage /> },
      { path: "library", element: <LibraryPage /> },
      {
        path: "apps/:appId/run",
        HydrateFallback: Loading,
        lazy: async () => ({ Component: (await import("#pages/apps.tsx")).RunAppPage }),
      },
      {
        path: "apps/:appId?",
        HydrateFallback: Loading,
        lazy: async () => ({ Component: (await import("#pages/apps.tsx")).AppsPage }),
      },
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
