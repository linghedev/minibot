/**
 * 命令工具为当前 Bot 生成最小 Seatbelt 权限。命令不能启动子进程，仅允许 Bash 内建命令和固定的系统工具。
 */
import {
  checkWorkspaceForCommand,
  prepareWorkspace,
  workspaceOperation,
} from "#machine/workspace.ts";
import { workspaceProcess } from "./workspace-process.ts";
import type { ToolDef } from "./shared.ts";

/** 成功时返回命令的标准输出和错误输出，停止、超时和失败都抛错。 */
export function workspaceBashTool(botId: string): ToolDef {
  return {
    name: "bash",
    description:
      "在 Bot 工作区内执行 Bash 内建命令或末尾的一条系统工具。不能联网、派生进程、用管道、后台任务或命令替换。脚本先读再决定是否可用 source，仅能执行内建命令或以 exec 结束。单条外部命令用 exec，如 exec ls -l。",
    parameters: {
      type: "object",
      properties: {
        command: { type: "string", description: "工作区中执行的命令" },
        timeout: { type: "number", description: "超时秒数，默认 30，最多 60" },
      },
      required: ["command"],
    },
    execute: (params, signal) =>
      workspaceOperation(botId, async () => {
        signal?.throwIfAborted();
        const { work, resources } = await prepareWorkspace(botId);
        await checkWorkspaceForCommand(work, signal);
        await checkWorkspaceForCommand(resources, signal);
        return (
          (await workspaceProcess.run(
            {
              kind: "command",
              work,
              resources,
              command: String(params.command),
              timeout: Number(params.timeout) || 30,
            },
            signal,
          )) || "（没有输出）"
        );
      }),
  };
}
