/**
 * read 读取工作区内的文本，当前任务的记忆和日志按各自的绝对路径额外授权。
 */
import { readWorkspaceFile } from "#machine/workspace.ts";
import { type ToolDef, truncate } from "./shared.ts";

/** 文本大小有上限；没有读全文件时，结果末尾写明总行数和实际范围。 */
export function readTool(botId: string, sessionId: string): ToolDef {
  return {
    name: "read",
    description: "读取工作区内的文本文件。可以用 offset（从 1 开始的行号）和 limit 分段读。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "文件路径，相对路径以 Bot 工作区为起点" },
        offset: { type: "number", description: "从第几行开始，默认 1" },
        limit: { type: "number", description: "最多读多少行，默认 2000" },
      },
      required: ["path"],
    },
    async execute(params, signal) {
      const file = await readWorkspaceFile(
        botId,
        String(params.path),
        20 * 1024 * 1024,
        {
          kind: "read",
          sessionId,
        },
        signal,
      );
      if (!file.data) throw new Error("文本文件超过 20 MB，请先在工作区拆分成小文件");
      const lines = file.data.toString("utf8").split("\n");
      const start = Math.max(1, Number(params.offset ?? 1));
      const end = Math.min(lines.length, start - 1 + Number(params.limit ?? 2000));
      const body = truncate(lines.slice(start - 1, end).join("\n"));
      if (start === 1 && end === lines.length) return body;
      return `${body}\n\n（共 ${lines.length} 行，以上是第 ${start}–${end} 行）`;
    },
  };
}
