/**
 * D6 团队记忆：`team_memory` 工具（`read`、`append`、`replace`，经 `call` 请 server 执行）。系统提示词里说明团队记忆和 Bot 记忆的区别。
 * 团队记忆的全文仍然由 `job.teamMemory` 带来，写在系统提示词的「团队记忆」一节（`prompt.ts`）。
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

const PROMPT = `## 团队记忆和你的记忆

记忆有两份，分工不同：
- **团队记忆**（下面「团队记忆」一节，所有 Bot 每次任务都会读到）：对所有 Bot 都成立的约定和事实，例如「改配置文件之前先备份原文件」、巡检标准、联系人。只能用 team_memory 工具改（append 追加、replace 改掉或删掉其中一段），不要用 write、edit 去改别的文件来代替。
- **你的记忆**（下面「你的记忆」一节）：只和你自己这份工作有关的事，例如某个成员对你的要求、你负责的服务的做法、上次处理到哪。用 write、edit 改你的记忆文件。

成员说「以后所有 Bot 都要……」「大家都……」「记到团队记忆里」，或者说的是对整个团队都成立的规矩时，用 team_memory 记进团队记忆；只和你有关的记到你的记忆。两者都只记事实和约定，不记做过什么的流水（那些在工作日志里），不记密码、密钥。
写之前看一眼团队记忆里是不是已经有了：有相近的就用 replace 改那一条，不要重复追加；过时或者成员说不要了的，用 replace 删掉（new 写空字符串）。团队记忆分了节时，新的一条放进对应的那一节：用 replace 把那一节的最后一条换成「最后一条 + 换行 + 新的一条」；没有合适的节时才用 append。
下面「团队记忆」一节是这次任务开始时的内容。你在这次任务里用 team_memory 改过之后，以工具返回的全文为准。`;

/** 团队记忆这条功能：每个任务一个 `team_memory` 工具，加上系统提示词里两份记忆的分工。 */
export const teamMemoryFeature: Feature = {
  tools: (ctx) => [
    teamMemoryTool((args, signal) =>
      ctx.call("team_memory", args, signal).then((outcome) => outcome.content),
    ),
  ],
  prompt: () => PROMPT,
};
