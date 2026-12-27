/**
 * 设备、可选组件管理和工作环境共用发布入口。先分派子命令，前两者不加载 Pi 或连接工作环境。
 */
import { runnerArgs } from "#cli/launch.ts";

const args = runnerArgs();
if (args[0] === "device") {
  const { runDevice } = await import("./device/main.ts");
  await runDevice(args.slice(1));
} else if (args[0] === "components") {
  const { runComponents } = await import("#cli/components.ts");
  try {
    process.exitCode = await runComponents(args.slice(1));
  } catch (error) {
    console.error(error instanceof Error ? error.message : "可选组件管理失败");
    process.exitCode = 1;
  }
} else {
  await import("./workspace-main.ts");
}
