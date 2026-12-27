/**
 * write 通过工作区文件进程写入文本。与同一 Bot 的 edit 和命令排队，避免覆盖未完成的修改。
 */
import { workspaceOperation, writeWorkspaceFile } from "#machine/workspace.ts";
import type { ToolDef } from "./shared.ts";

/** 成功时返回写入的绝对路径；替换已有文件时调用方提供全部内容。 */
export function writeTool(botId: string): ToolDef {
  return {
    name: "write",
    description: "写入工作区内的文件，整个覆盖。目录不存在时自动创建。只改一部分时用 edit。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "文件路径，相对路径以 Bot 工作区为起点" },
        content: { type: "string", description: "文件的全部内容" },
      },
      required: ["path", "content"],
    },
    execute: (params, signal) =>
      workspaceOperation(botId, async () => {
        signal?.throwIfAborted();
        const path = await writeWorkspaceFile(
          botId,
          String(params.path),
          Buffer.from(String(params.content)),
          signal,
        );
        return `已写入 ${path}`;
      }),
  };
}
