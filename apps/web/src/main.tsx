/** 浏览器端入口：挂上请求缓存（TanStack Query）和路由，渲染到 #root。 */
import { QueryClientProvider } from "@tanstack/react-query";
import { createRoot } from "react-dom/client";
import { RouterProvider } from "react-router";
import { createQueryClient } from "#lib/query-client.ts";
import { router } from "./routes.tsx";
import "./index.css";

// macOS 的系统字体支持细分字重，首屏渲染前选定，避免文字换行位置跳动。
if (navigator.userAgent.includes("Macintosh")) document.documentElement.dataset.platform = "mac";

createRoot(document.getElementById("root")!).render(
  <QueryClientProvider client={createQueryClient()}>
    <RouterProvider router={router} />
  </QueryClientProvider>,
);
