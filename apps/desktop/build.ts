/**
 * 生成独立的 Electron 应用目录。业务网页由团队站点提供，预加载脚本和本地页面不能载入 Node 依赖。
 * 只有设备进程接收电脑组件清单。开发归档与应用目录同级，正式分发由安装器按嵌入清单下载。
 */
import { copyFile, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  desktopComputerBytes,
  desktopComputerZip,
  loadComputerRelease,
} from "@minibot/runner/computer-release";
import { build } from "esbuild";
import pkg from "./package.json" with { type: "json" };

const root = fileURLToPath(new URL(".", import.meta.url));
const target = join(root, "dist/app");
const shell = join(target, "shell");
const release = loadComputerRelease();
const manifest = join(root, "dist/computer-release.json");
const archive = join(root, "dist", desktopComputerZip);
const bytes = desktopComputerBytes(
  release,
  Boolean(
    process.env.MINIBOT_MAC_SIGN_IDENTITY?.trim() || process.env.MINIBOT_MAC_NOTARY_PROFILE?.trim(),
  ),
  new URL("../computer-use/macos/dist/" + desktopComputerZip, import.meta.url),
);
if (!release)
  console.warn(
    "桌面包缺少 computer 组件清单，无法安装电脑操作。开发构建请先运行 pnpm build:computer，再运行 pnpm build:desktop。",
  );
await rm(manifest, { force: true });
await rm(archive, { force: true });
await rm(target, { recursive: true, force: true });
await mkdir(shell, { recursive: true });

await Promise.all([
  build({
    absWorkingDir: root,
    entryPoints: ["src/device-worker.ts"],
    outfile: join(target, "device-worker.mjs"),
    platform: "node",
    format: "esm",
    target: "node22",
    bundle: true,
    define: {
      MINIBOT_BUNDLED_COMPUTER: JSON.stringify(release),
      MINIBOT_DESKTOP_LOCAL_COMPUTER: JSON.stringify(Boolean(bytes)),
    },
  }),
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
  build({
    absWorkingDir: root,
    entryPoints: ["src/shell/device.ts"],
    outfile: join(shell, "device.js"),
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
  copyFile(join(root, "src/shell/device.html"), join(shell, "device.html")),
  copyFile(join(root, "src/shell/device.css"), join(shell, "device.css")),
  copyFile(join(root, "src/shell/index.html"), join(shell, "index.html")),
  copyFile(join(root, "src/shell/index.css"), join(shell, "index.css")),
  copyFile(join(root, "../web/public/logo.svg"), join(shell, "logo.svg")),
  copyFile(join(root, "../../LICENSE"), join(target, "LICENSE")),
  copyFile(
    new URL("./LICENSE", import.meta.resolve("zod/package.json")),
    join(target, "LICENSE.zod"),
  ),
]);

// 封装阶段使用本次编译时的清单，避免两个阶段之间重建组件导致清单和设备进程不一致。
if (bytes) await writeFile(archive, bytes, { flag: "wx" });
if (release) await writeFile(manifest, JSON.stringify(release), { flag: "wx" });
