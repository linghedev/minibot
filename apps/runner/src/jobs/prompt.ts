/**
 * 每次任务把内置技能正文放在最前面，随后给出运行环境、成员技能清单和四份资料。
 * 只拼接数据，不对成员提供的内容做模板替换。记忆和台账的全文仍留在机器上。
 */
import type { JobSkill } from "@minibot/protocol";
import { builtinSkill } from "#skills/builtin.ts";
import { botDir, botsDir, memoryPath } from "#machine/home.ts";
import { ledgerPath } from "#machine/ledger.ts";

/** Bot 记忆和台账各最多放进提示词多少行。超出的留在文件里，提示词里写明还有几行、请 Bot 精简。 */
export const NOTES_LINES_MAX = 200;

/** 拼系统提示词需要的内容。 */
export type PromptInput = {
  /** `name` 是机器在 server 上的名称；`user` 是 runner 的系统用户，Bot 以它的身份操作。 */
  machine: { name: string; hostname: string; os: string; user: string };
  bot: { id: string; name: string; prompt: string };
  teamMemory: string;
  botMemory: string;
  ledger: string;
  /** 本机所有 Bot 的目录名（id）和名称，包括自己。 */
  bots: { id: string; name: string }[];
  skills: JobSkill[];
};

/**
 * 把一份原文放进标签。原文里和结束标签一样的文字改掉一个字符，免得后面的内容看起来在标签外面。
 * @param linesMax 最多放几行，超出的换成一行说明
 */
function quoted(tag: string, text: string, linesMax = Number.POSITIVE_INFINITY): string {
  const lines = text.trimEnd().split("\n");
  const omitted = lines.length - linesMax;
  const shown =
    omitted > 0
      ? `${lines.slice(0, linesMax).join("\n")}\n（后面还有 ${omitted} 行没有放进来，去文件里看，并把它精简到 ${linesMax} 行以内）`
      : text;
  return `<${tag}>\n${shown.trim() ? shown.replaceAll(`</${tag}>`, `<\\/${tag}>`) : "（空）"}\n</${tag}>`;
}

/** 每个任务都注入内置技能，成员安装的同名技能只出现在清单里。 */
export function buildSystemPrompt(input: PromptInput): string {
  const { bot, machine, bots, skills } = input;
  const others = bots
    .filter((b) => b.id !== bot.id)
    .map((b) => `- ${b.name || "（未知名称）"}：${botDir(b.id)}`);
  const list = skills.map(
    (s) =>
      `- ${s.name}（${s.owner === "team" ? "团队共享的" : "你自己的"}）：${s.description.replace(/\s+/g, " ").trim()}`,
  );
  return [
    builtinSkill,
    `## 运行环境

你是 ${bot.name}，在机器「${machine.name}」（主机名 ${machine.hostname}，${machine.os}）上以系统用户 ${machine.user} 的身份操作。
- 你的目录：${botDir(bot.id)}
- 你的记忆：${memoryPath(bot.id)}
- 机器台账：${ledgerPath}
- 记忆和台账各最多显示 ${NOTES_LINES_MAX} 行
- 本机 Bot 目录：${botsDir}`,
    ...(others.length ? [`本机的其他 Bot：\n${others.join("\n")}`] : []),
    `## 成员安装的技能\n\n${list.join("\n") || "（还没有）"}`,
    "## 资料",
    quoted("role", bot.prompt),
    quoted("team-memory", input.teamMemory),
    quoted("memory", input.botMemory, NOTES_LINES_MAX),
    quoted("ledger", input.ledger, NOTES_LINES_MAX),
  ].join("\n\n");
}
