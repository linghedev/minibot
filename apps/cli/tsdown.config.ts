import { loadFiles } from "@minibot/runner/skill-files";
import { defineConfig } from "tsdown";

// 发布的只有这一个包：server、runner、protocol 和下面列出的依赖都打进 dist，web 的构建结果和数据库的迁移 SQL 拷到旁边。
export default defineConfig({
  entry: "src/cli.ts",
  dts: false,
  define: { MINIBOT_BUNDLED_SKILL: JSON.stringify(loadFiles()) },
  copy: [
    { from: "../web/dist", rename: "web" },
    { from: "../server/drizzle", rename: "drizzle" },
  ],
  // 打进 bundle 的依赖必须列在这里，否则构建报错。不能打包的依赖（如 pi）写进本包的 dependencies。
  deps: {
    onlyBundle: [
      "hono",
      "@hono/node-server",
      "ws",
      "drizzle-orm",
      "postgres",
      "croner",
      // server 为文档工具生成可导入的 .mdoc 归档。
      "fflate",
      "@noble/hashes",
      // 技能的 SKILL.md 开头的 YAML frontmatter（D4）。
      "yaml",
      // protocol 里 runner 和 server 之间的消息校验。
      "zod",
      // runner 的内核：打包时去掉用不到的代码（包括各家模型厂商的 SDK）。
      "@earendil-works/pi-agent-core",
      "@earendil-works/pi-ai",
      "@earendil-works/pi-schema",
      "partial-json",
    ],
  },
});
