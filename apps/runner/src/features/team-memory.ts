/**
 * D6 团队记忆：`team_memory` 工具（`read`、`append`、`replace`，经 `call` 请 server 执行）。
 *
 * 给模型的参数是平铺的，在这里整理成协议里的 `TeamMemoryArgs`；缺字段这类能在本地判断的错误直接抛给模型，不发给 server
 * （server 入口的校验不过时 `call` 会被丢掉，工具只能等到超时）。`replace` 的原文是否恰好出现一次由 server 判断。
 */
import type { TeamMemoryArgs } from "@minibot/protocol";
import type { Feature } from "./features.ts";
import type { ToolDef } from "#tools/shared.ts";

const parameters = {
  type: "object",
  properties: {
    action: {
      type: "string",
      enum: ["read", "append", "replace"],
      description:
        "read 读出团队记忆现在的全文；append 在末尾另起一段追加；replace 把其中一段原文换成新的",
    },
    text: { type: "string", description: "append 必填：要追加的一段 Markdown" },
    old: {
      type: "string",
      description:
        "replace 必填：要换掉的原文，逐字一致，并且在全文里只出现一次（出现多次时多带一些上下文）",
    },
    new: {
      type: "string",
      description: "replace 必填：换成的内容。写空字符串就是删掉那一段",
    },
  },
  required: ["action"],
};

/**
 * 把模型填的参数整理成协议里的结构。
 * @throws 动作不认识、缺必填的字段时抛错，信息是给模型看的
 */
function teamMemoryArgs(p: Record<string, unknown>): TeamMemoryArgs {
  if (p.action === "read") return { action: "read" };
  if (p.action === "append") {
    if (typeof p.text !== "string" || !p.text.trim()) throw new Error("append 需要 text");
    return { action: "append", text: p.text };
  }
  if (p.action === "replace") {
    // 和协议的 `filled` 一致：只有空白的 `old` 在这里就拒绝。发出去会被 server 当成不合法的消息丢掉，工具要等到超时。
    if (typeof p.old !== "string" || !p.old.trim())
      throw new Error("replace 需要 old：要换掉的原文");
    if (typeof p.new !== "string")
      throw new Error("replace 需要 new：换成的内容，删掉那一段时写空字符串");
    return { action: "replace", old: p.old, new: p.new };
  }
  throw new Error("action 只能是 read、append、replace");
}

/**
 * 生成一个任务用的 `team_memory` 工具。
 * @param call 请 server 执行并返回给模型看的内容；失败时抛错，信息同样是给模型看的
 */
export function teamMemoryTool(
  call: (args: TeamMemoryArgs, signal?: AbortSignal) => Promise<string>,
): ToolDef {
  return {
    name: "team_memory",
    description:
      "读或改团队记忆：全团队所有 Bot 共用的一份 Markdown，每个 Bot 每次任务都会读到。只写对所有 Bot 都成立的约定和事实（例如「改配置文件之前先备份原文件」、巡检标准、联系人）。团队记忆存在 server 上，这个工具由 server 执行；改完返回改动之后的全文。",
    parameters,
    execute: async (params, signal) => call(teamMemoryArgs(params), signal),
  };
}

/** 团队记忆这条功能：每个任务一个 `team_memory` 工具。 */
export const teamMemoryFeature: Feature = {
  tools: (ctx) => [
    teamMemoryTool((args, signal) =>
      ctx.call("team_memory", args, signal).then((outcome) => outcome.content),
    ),
  ],
};
