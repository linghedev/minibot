/** Office 引擎依赖的 macOS 系统隔离是否可用。单独成文件，只查状态的命令不用加载数据目录和引擎。 */
import { accessSync, constants } from "node:fs";

/** 隔离程序的固定路径。 */
export const SANDBOX = "/usr/bin/sandbox-exec";

/** 当前进程是否可以尝试启用隔离：要求非 root 的 macOS，并有 `sandbox-exec` 和系统 Perl。 */
export function officeIsolationAvailable(): boolean {
  if (process.platform !== "darwin" || !process.getuid?.() || !process.geteuid?.()) return false;
  try {
    accessSync(SANDBOX, constants.X_OK);
    accessSync("/usr/bin/perl", constants.X_OK);
    return true;
  } catch {
    // 缺少任一程序或没有执行权限，都按不可用处理。
    return false;
  }
}
