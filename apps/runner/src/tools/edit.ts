/**
 * edit 把工作区文件里唯一的一段原文换成新内容。读和写在同一 Bot 的任务队列中执行。
 */
import { readWorkspaceFile, workspaceOperation, writeWorkspaceFile } from "#machine/workspace.ts";
import type { ToolDef } from "./shared.ts";

/** 只替换一处逐字相同的内容；成功时返回文件绝对路径。 */
export function editTool(botId: string): ToolDef {
  return {
    name: "edit",
    description:
      "替换工作区文件中的一段文字。oldText 必须和文件内容逐字一致，并且只出现一次；不唯一时多带几行上下文。",
    parameters: {
      type: "object",
      properties: {
        path: { type: "string", description: "文件路径，相对路径以 Bot 工作区为起点" },
        oldText: { type: "string", description: "要替换的原文" },
        newText: { type: "string", description: "替换后的内容" },
      },
      required: ["path", "oldText", "newText"],
    },
    execute: (params, signal) =>
      workspaceOperation(botId, async () => {
        const path = String(params.path);
        const oldText = String(params.oldText);
        const file = await readWorkspaceFile(
          botId,
          path,
          20 * 1024 * 1024,
          { kind: "write" },
          signal,
        );
        if (!file.data) throw new Error("文本文件超过 20 MB，请先在工作区拆分成小文件");
        const text = file.data.toString("utf8");
        const count = oldText ? text.split(oldText).length - 1 : 0;
        if (count === 0)
          throw new Error(`${file.path} 里没有找到 oldText，先用 read 看一下当前内容`);
        if (count > 1)
          throw new Error(`oldText 在 ${file.path} 里出现了 ${count} 次，多带几行上下文让它唯一`);
        await writeWorkspaceFile(
          botId,
          path,
          Buffer.from(text.replace(oldText, () => String(params.newText))),
          signal,
        );
        return `已修改 ${file.path}`;
      }),
  };
}
