/**
 * 分享设计稿时只挂载示例页面。保留 /design 前缀，分享对话或设置的地址时可直接打开相应页面。
 * 入口不加载正式路由、登录状态或 WebSocket。
 */
import { createRoot } from "react-dom/client";
import { BrowserRouter, Navigate, Route, Routes } from "react-router";
import { paths } from "#lib/paths.ts";
import DesignApp from "#design/app.tsx";
import "./index.css";

if (navigator.userAgent.includes("Macintosh")) document.documentElement.dataset.platform = "mac";

const start = paths("/design").bot("bot-host-35");

createRoot(document.getElementById("root")!).render(
  <BrowserRouter>
    <Routes>
      <Route path="/design/*" element={<DesignApp />} />
      <Route path="*" element={<Navigate to={start} replace />} />
    </Routes>
    <p
      role="note"
      className="pointer-events-none fixed inset-x-0 top-3 z-50 hidden text-center text-body-sm [body:has(input[type=password]:focus)_&]:block"
    >
      <span className="rounded-full border bg-background px-3 py-1 text-muted-foreground">
        交互演示，请勿输入真实密码或密钥
      </span>
    </p>
  </BrowserRouter>,
);
