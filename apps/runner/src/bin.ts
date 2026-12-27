/**
 * 可执行文件 `minibot-runner` 的入口：`minibot-runner --server URL` 或 `minibot-runner device …`，没有 `runner` 子命令。
 * `pnpm build:runner` 用 `bun build --compile` 从这个文件编译；也可以用 Node 直接运行它。
 *
 * `main.ts` 一加载就解析参数，所以先声明启动方式，再用动态导入加载它。
 */
import { markStandalone } from "#cli/launch.ts";

markStandalone();
await import("./main.ts");
