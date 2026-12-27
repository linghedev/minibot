/**
 * 生成独立的 Electron 应用目录。只复制本地连接页，业务网页由团队站点提供。
 * 主进程、预加载脚本和连接页分别编译，后两者不能载入 Node 依赖。
 */
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import pkg from "./package.json" with { type: "json" };

const root = fileURLToPath(new URL(".", import.meta.url));
const target = join(root, "dist/app");
const shell = join(target, "shell");
await rm(target, { recursive: true, force: true });
await mkdir(shell, { recursive: true });

await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ["src/main.ts"],
    outfile: join(target, "main.cjs"),
    platform: "node",
    format: "cjs",
    external: ["electron"],
    target: "node22",
    bundle: true,
  }),
  build({
    absWorkingDir: root,
    entryPoints: ["src/preload.ts"],
    outfile: join(target, "preload.cjs"),
    platform: "browser",
    format: "cjs",
    external: ["electron"],
    bundle: true,
  }),
  build({
    absWorkingDir: root,
    entryPoints: ["src/shell/index.ts"],
    outfile: join(shell, "index.js"),
    platform: "browser",
    bundle: true,
  }),
  writeFile(
    join(target, "package.json"),
    JSON.stringify({
      name: "minibot",
      productName: "minibot",
      description: pkg.description,
      version: pkg.version,
      main: "main.cjs",
      license: "MIT",
    }),
  ),
  copyFile(join(root, "src/shell/index.html"), join(shell, "index.html")),
  copyFile(join(root, "src/shell/index.css"), join(shell, "index.css")),
  copyFile(join(root, "../web/public/logo.svg"), join(shell, "logo.svg")),
  copyFile(join(root, "../../LICENSE"), join(target, "LICENSE")),
  copyFile(
    new URL("./LICENSE", import.meta.resolve("zod/package.json")),
    join(target, "LICENSE.zod"),
  ),
]);
