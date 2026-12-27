/**
 * 两种 Runner 共用发布入口。先按子命令选择职责，设备进程不加载工作环境的 SDK、任务恢复和机器身份。
 */
import { runnerArgs } from "#cli/launch.ts";

const args = runnerArgs();
if (args[0] === "device") {
  const { runDevice } = await import("./device/main.ts");
  await runDevice(args.slice(1));
} else {
  await import("./workspace-main.ts");
}
