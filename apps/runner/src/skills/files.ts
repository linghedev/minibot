/**
 * 开发时直接读取 Markdown。tsdown 和 Bun 构建时调用同一个函数把内容内嵌到产物里，
 * 发布后无需源码目录。只收录指定的文件，避免把同目录下的草稿打进发布包。
 */
import { readFileSync } from "node:fs";

function read(path: string): string {
  const text = readFileSync(new URL(`../../skills/${path}`, import.meta.url), "utf8").trim();
  if (!text) throw new Error(`内置技能文件为空：${path}`);
  return text;
}

/** 读取必读正文、参考文件和压缩模板。缺少任一文件时直接报错。 */
export function loadFiles() {
  const references: Record<string, string> = {};
  for (const name of [
    "memory",
    "deliver",
    "doc",
    "apps",
    "routine",
    "mcp",
    "skills",
    "devices",
    "office",
    "browser",
    "computer",
  ]) {
    const path = `references/${name}.md`;
    references[path] = read(`minibot/${path}`);
  }
  const commands = ["find-skills", "grill-me", "minibot-doc"].map((name) => ({
    name,
    markdown: read(`${name}/SKILL.md`),
  }));
  return { skill: read("minibot/SKILL.md"), references, commands, summary: read("summary.md") };
}
