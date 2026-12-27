/** 路由表：全站有哪些页面、地址是什么，只在这一个文件里定义（页面结构见 PRD 4.8 节）。 */
import { lazy, Suspense } from "react";
import { createBrowserRouter, Navigate } from "react-router";
import { NotFound } from "#components/layout/layout.tsx";
import { SETTINGS_SECTIONS, settingsRoute } from "#lib/paths.ts";
import { BoardPage } from "#pages/board.tsx";
import { BotPage } from "#pages/bot.tsx";
import { ChatPage } from "#pages/chat.tsx";
import { Gate } from "#pages/auth/gate.tsx";
import { HomePage } from "#pages/home.tsx";
import { InvitePage } from "#pages/auth/invite.tsx";
import { MachinesPage } from "#pages/machines.tsx";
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
      { path: "bots/:botId/deliverables", element: <BotPage tab="deliverables" /> },
      { path: "bots/:botId/settings", element: <BotPage tab="settings" /> },
      { path: "chats/:chatId", element: <ChatPage /> },
      { path: "machines", element: <MachinesPage /> },
      { path: "board", element: <BoardPage tab="memory" /> },
      { path: "board/skills", element: <BoardPage tab="skills" /> },
      { path: "board/skills/:skillId", element: <BoardPage tab="skills" /> },
      { path: "board/connections", element: <BoardPage tab="connections" /> },
      { path: "board/deliverables", element: <BoardPage tab="deliverables" /> },
      ...SETTINGS_SECTIONS.map((section) => ({
        path: settingsRoute(section),
        element: <SettingsPage key={section} section={section} />,
      })),
      { path: "*", element: <NotFound what="页面" /> },
    ],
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
