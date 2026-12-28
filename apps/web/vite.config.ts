/** 网页构建配置。分享设计稿时替换入口，正式应用仍由 main.tsx 启动。 */
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { readerPlugin } from "./reader-plugin.ts";

// 开发时 `/api`、`/im-hook` 和 `/ws` 转给哪个 server。默认是 `pnpm dev:server` 的 3000 端口；
// server 跑在别的端口时用环境变量 MINIBOT_SERVER 指过去，例如 MINIBOT_SERVER=http://localhost:3932。
const server = process.env.MINIBOT_SERVER ?? "http://localhost:3000";

export default defineConfig(({ mode }) => ({
  plugins: [
    react(),
    tailwindcss(),
    readerPlugin(),
    mode === "design" && {
      name: "minibot-design",
      transformIndexHtml: {
        order: "pre",
        handler(html) {
          return {
            html: html
              .replace("/src/main.tsx", "/src/design.tsx")
              .replace("<title>minibot</title>", "<title>minibot · 交互演示</title>"),
            tags: [
              { tag: "meta", attrs: { name: "robots", content: "noindex" } },
              {
                tag: "meta",
                attrs: {
                  name: "description",
                  content:
                    "体验 minibot 的团队对话、例行任务和资料库。演示使用示例数据，无需登录。",
                },
              },
            ],
          };
        },
      },
    },
  ],
  build: mode === "design" ? { outDir: "../../dist/design", emptyOutDir: true } : {},
  server: {
    proxy: {
      "/hook/": server,
      "/api": server,
      "/im-hook": server,
      "/ws": { target: server, ws: true },
    },
  },
}));
