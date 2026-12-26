/**
 * 内置技能随 runner 发布，启动时一次加载。只有正文进入每次任务，参考文件按需返回，
 * 不查询成员技能，也不把模型传来的路径拼到本机目录上。压缩对话的模板供独立的摘要会话使用。
 */
import { loadFiles } from "./files.ts";

declare const MINIBOT_BUNDLED_SKILL: ReturnType<typeof loadFiles>;
const files = typeof MINIBOT_BUNDLED_SKILL === "undefined" ? loadFiles() : MINIBOT_BUNDLED_SKILL;

/** `SKILL.md` 去掉开头的 frontmatter 之后的正文。没有 frontmatter 时是全文。 */
export function skillBody(text: string): string {
  const match = /^﻿?---[ \t]*\r?\n[\s\S]*?(?:^|\r?\n)---[ \t]*(?:\r?\n|$)/.exec(text);
  return match ? text.slice(match[0].length) : text;
}

/** 每个任务必读的内置技能正文，不带技能元数据。 */
export const builtinSkill = skillBody(files.skill).trim();
if (!builtinSkill) throw new Error("内置技能 minibot 的 SKILL.md 正文为空");

/** 压缩上下文专用，普通任务不加载这段指令。 */
export const SUMMARY_PROMPT = files.summary;

/** 独立技能连同元数据打进发布包，启动时写到机器上供 Pi 原生加载。 */
export const builtinCommands = files.commands;

/** 只允许读取内置技能登记的参考文件，路径不匹配时抛错。 */
export function readReference(path: string): string {
  // 以前的会话可能还记着旧路径。兼容旧工具调用，但没有第二份正文。
  const old = builtinCommands.find(({ name }) => path === `references/${name}.md`);
  if (old) return skillBody(old.markdown).trim();
  if (!Object.hasOwn(files.references, path))
    throw new Error(`没有这个内置参考文件，可选：${Object.keys(files.references).join("、")}`);
  return files.references[path]!;
}
