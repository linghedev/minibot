/**
 * 技能（D4）在网页上怎么显示：归属的说法、大小、团队设置里的分组、对话里事件行的文字、详情里「字段」一栏的内容。
 * 不依赖 React，团队设置、Bot 设置、对话和测试共用。
 */
import type { Bot, Machine, Owner, Part, Skill } from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";

/** 只使用当前在线的 runner 在握手时公布的技能，避免离线后显示旧清单。 */
export function onlinePi(machines: readonly Machine[] = []) {
  return new Map(machines.flatMap((m) => (m.online && m.pi ? [[m.id, m.pi] as const] : [])));
}

/**
 * 归属怎么说：团队共享的是「团队共享」，Bot 自己的是「db-01 自己的」。
 * @param botName 归属的那个 Bot 的名称；不知道（Bot 列表还没取到、Bot 已经删了）时写「它自己的」
 */
export function ownerText(owner: Owner, botName?: string): string {
  if (owner.kind === "team") return "团队共享";
  return botName ? zh`${botName}自己的` : "它自己的";
}

/** 技能的大小：「512 B」「18 KB」「2.4 MB」。一条技能最多 8 MB，所以要到 MB。 */
export function sizeText(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
}

/** 列表里一条技能右边那一小段：「4 个文件 · 18 KB」。 */
export function filesText(skill: Pick<Skill, "files" | "size">): string {
  return `${skill.files.length} 个文件 · ${sizeText(skill.size)}`;
}

/** 团队设置「技能」的两部分：团队共享的，和按 Bot 分组的各个 Bot 自己的。 */
export type SkillGroups = {
  team: Skill[];
  bots: { botId: string; bot?: Bot | undefined; skills: Skill[] }[];
};

/**
 * 把技能分成团队共享的和各个 Bot 自己的。顺序照 server 给的（先团队共享的，再按 Bot 新建的先后，同一归属内按名称）。
 * @param bots Bot 列表，用来给分组配上名称；找不到的 Bot（刚被删）`bot` 为空
 */
export function groupSkills(
  skills: readonly Skill[],
  bots: readonly Bot[] | undefined,
): SkillGroups {
  const team: Skill[] = [];
  const byBot = new Map<string, Skill[]>();
  for (const skill of skills) {
    if (skill.owner.kind === "team") team.push(skill);
    else {
      const list = byBot.get(skill.owner.botId) ?? [];
      byBot.set(skill.owner.botId, list);
      list.push(skill);
    }
  }
  return {
    team,
    bots: [...byBot].map(([botId, list]) => ({
      botId,
      bot: bots?.find((b) => b.id === botId),
      skills: list,
    })),
  };
}

const EVENT_ACTION = { install: "已安装", update: "已更新" } as const;

/**
 * Bot 的 `skill` 工具调用在对话里显示成居中事件行时的文字（DESIGN.md「居中的事件行」）。
 * @param botName 技能归属的那个 Bot 的名称，写进「（db-01 自己的）」；不知道时写「（它自己的）」
 * @returns 装好、覆盖、改了归属、删除时的一句；别的工具、`list`、`use`、还在执行、失败时返回 `undefined`，照常显示成一行工具调用
 */
export function skillEventText(
  part: Extract<Part, { kind: "tool" }>,
  botName?: string,
): string | undefined {
  if (part.tool !== "skill" || part.state !== "ok" || !part.skill) return undefined;
  const { action, name, owner } = part.skill;
  if (action === "remove") return `已删除技能「${name}」`;
  if (action === "move")
    return zh`已把技能「${name}」改成${owner.kind === "team" ? "团队共享" : ownerText(owner, botName)}`;
  return `${EVENT_ACTION[action]}技能「${name}」（${ownerText(owner, botName)}）`;
}

/** 详情「字段」一栏的一行：字段名和它在 frontmatter 里的值（多行的保留换行）。 */
export type FrontmatterField = { key: string; value: string };

/**
 * 从 frontmatter 的 YAML 原文里取出 `name`、`description` 以外的顶层字段，给详情页「字段」一栏显示。
 * 不完整解析 YAML：按「顶格写的 `key:`」切开，值是这一行冒号后面的部分加上之后缩进的各行（去掉共同的缩进），
 * 所以 `metadata` 这样的映射会显示成多行。只有一行的值去掉外层的引号。
 */
export function frontmatterFields(yaml: string): FrontmatterField[] {
  const fields: { key: string; lines: string[] }[] = [];
  for (const line of yaml.split(/\r?\n/)) {
    const top = /^([^\s#][^:]*):(.*)$/.exec(line);
    if (top) fields.push({ key: top[1]!.trim(), lines: [top[2]!.trim()] });
    // 顶格的注释不属于哪个字段；缩进的行（映射、多行字符串）接在上一个字段后面。
    else if (fields.length > 0 && line.trim() !== "" && !line.startsWith("#"))
      fields.at(-1)!.lines.push(line);
  }
  return fields
    .filter((f) => f.key !== "name" && f.key !== "description")
    .map(({ key, lines }) => {
      const [first, ...rest] = lines;
      const indent = Math.min(...rest.map((l) => /^\s*/.exec(l)![0].length));
      const body = rest.map((l) => l.slice(indent));
      const value = (first ? [first, ...body] : body).join("\n");
      const unquoted = /^(["'])(.*)\1$/.exec(value);
      return { key, value: rest.length === 0 && unquoted ? unquoted[2]! : value };
    });
}
