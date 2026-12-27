/**
 * 基础文件与命令工具在当前任务的 Bot 工作区执行。没有受验证的系统隔离时，仍可使用不依赖本地文件的工具。
 */
import { workspaceIsolationAvailable } from "./bash.ts";
import { editTool } from "./edit.ts";
import { readTool } from "./read.ts";
import type { ToolDef } from "./shared.ts";
import { workspaceBashTool } from "./workspace-bash.ts";
import { writeTool } from "./write.ts";

/** 按原来的顺序给出当前任务可用的命令与文件工具。 */
export function workspaceTools(botId: string, sessionId: string): ToolDef[] {
  if (!workspaceIsolationAvailable()) return [];
  return [workspaceBashTool(botId), readTool(botId, sessionId), writeTool(botId), editTool(botId)];
}
