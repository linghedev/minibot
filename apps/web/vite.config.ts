import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { readerPlugin } from "./reader-plugin.ts";

// 开发时 `/api` 和 `/ws` 转给哪个 server。默认是 `pnpm dev:server` 的 3000 端口；
// server 跑在别的端口时用环境变量 MINIBOT_SERVER 指过去，例如 MINIBOT_SERVER=http://localhost:3932。
const server = process.env.MINIBOT_SERVER ?? "http://localhost:3000";

export default defineConfig({
  plugins: [react(), tailwindcss(), readerPlugin()],
  server: {
    proxy: { "/api": server, "/ws": { target: server, ws: true } },
  },
});
