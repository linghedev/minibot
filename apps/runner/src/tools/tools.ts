/**
 * 基础文件与命令工具，macOS 和 Linux 上都可用。相对路径从当前任务的 Bot 工作区开始。
 */
import { bashTool } from "./bash.ts";
import { editTool } from "./edit.ts";
import { readTool } from "./read.ts";
import type { ToolDef } from "./shared.ts";
import { writeTool } from "./write.ts";

/** 按固定顺序给出命令与文件工具。 */
export function workspaceTools(botId: string): ToolDef[] {
  return [bashTool(botId), readTool(botId), writeTool(botId), editTool(botId)];
}
