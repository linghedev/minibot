/**
 * 把 runner 编译成不依赖 Node 的可执行文件（PRD D-5、D-6）：`pnpm build:runner [平台…]`，不写平台时编译全部。
 * 产物是 `apps/runner/dist/minibot-runner-<平台>`，每个平台一个文件，里面带着 Bun 的运行时。
 *
 * 需要本机装有 Bun。编译别的平台时 Bun 会下载那个平台的运行时，要能访问外网。
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

import { loadComputerRelease } from "#cli/computer-release.ts";
import { loadFiles } from "#skills/files.ts";

// 平台名对应 `bun build --target` 的值。
const targets: Record<string, string> = {
  // x64 用 baseline：不要求 CPU 支持 AVX2，老机器和低端的赛扬、凌动也能跑。
  "linux-x64": "bun-linux-x64-baseline",
  "linux-arm64": "bun-linux-arm64",
  // 电脑操作组件只向 Apple 芯片的 Mac 发布。
  "darwin-arm64": "bun-darwin-arm64",
};

const wanted = process.argv.length > 2 ? process.argv.slice(2) : Object.keys(targets);
const unknown = wanted.filter((name) => !(name in targets));
if (unknown.length > 0) {
  console.error(`不认识的平台：${unknown.join("、")}。可选：${Object.keys(targets).join("、")}`);
  process.exit(1);
}

// 在 dist 里运行 bun：Bun 1.4.5 在 macOS 上编译本机平台时，会在当前目录留下一个 `.<随机串>.bun-build` 临时文件
// （约 85 MB），放在 dist 里不会进 git，编译完再删掉。
const dist = fileURLToPath(new URL("./dist", import.meta.url));
mkdirSync(dist, { recursive: true });
const skill = JSON.stringify(loadFiles());
const computer = wanted.includes("darwin-arm64") ? loadComputerRelease() : null;
for (const name of wanted) {
  const args = [
    "build",
    "--compile",
    "--define",
    `MINIBOT_BUNDLED_SKILL=${skill}`,
    "--define",
    `MINIBOT_BUNDLED_COMPUTER=${JSON.stringify(name === "darwin-arm64" ? computer : null)}`,
    // 可执行文件默认会读取启动目录里的 .env 和 bunfig.toml。runner 在哪个目录启动都应该一样，和用 Node 运行时一致。
    "--no-compile-autoload-dotenv",
    "--no-compile-autoload-bunfig",
    `--target=${targets[name]}`,
    "../src/bin.ts",
    "--outfile",
    `minibot-runner-${name}`,
  ];
  let failed = false;
  try {
    execFileSync("bun", args, { cwd: dist, stdio: "inherit" });
  } catch (error) {
    // bun 自己的报错已经打印出来了，这里只补上找不到 bun 的情况。
    if ((error as NodeJS.ErrnoException).code === "ENOENT")
      console.error("找不到 bun 命令：编译 runner 的可执行文件需要先安装 Bun（https://bun.sh）。");
    failed = true;
  }
  for (const file of readdirSync(dist)) if (file.endsWith(".bun-build")) rmSync(join(dist, file));
  if (failed) process.exit(1);
}
