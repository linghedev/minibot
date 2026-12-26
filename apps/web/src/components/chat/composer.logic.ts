/** 输入框里 @ 提及和 / 技能命令共用一组键盘操作。群聊的技能取决于消息里提到的 Bot。 */
import { skillCommandStart, type Skill, type PiCatalog } from "@minibot/protocol/api";

/** 光标前正在输入的提及。`start` 是 `@` 的位置，`query` 是 `@` 和光标之间的文字。 */
export type ActiveMention = { start: number; query: string };

/**
 * 找出光标前正在输入的提及：`@` 在开头或空白之后，且 `@` 到光标之间没有空白。
 * @returns 不在输入提及时返回 undefined
 */
export function activeMention(value: string, caret: number): ActiveMention | undefined {
  const before = value.slice(0, caret);
  const at = before.lastIndexOf("@");
  if (at < 0 || (at > 0 && !/\s/.test(before[at - 1]!))) return undefined;
  const query = before.slice(at + 1);
  return /\s/.test(query) ? undefined : { start: at, query };
}

/**
 * 用选中的名称替换正在输入的提及，后面补一个空格。
 * @returns 替换后的文字和新的光标位置
 */
export function applyMention(value: string, caret: number, mention: ActiveMention, name: string) {
  const insert = `@${name} `;
  return {
    value: value.slice(0, mention.start) + insert + value.slice(caret),
    caret: mention.start + insert.length,
  };
}

/** 群聊未选 Bot 时先列出内置和团队技能。选了多个 Bot 时只给出每个 Bot 都能使用的命令。 */
export function skillChoices(
  members: readonly Pick<Skill, "name" | "owner" | "description">[],
  machines: ReadonlyMap<string, PiCatalog>,
  targets: readonly { id: string; machineId?: string | undefined }[],
) {
  type Choice = { name: string; description: string; source: string };
  function choices(bot?: (typeof targets)[number]) {
    const items = new Map<string, Choice>();
    const skills = bot
      ? (machines.get(bot.machineId ?? "")?.skills ?? [])
      : [...machines.values()].flatMap((pi) => pi.skills.filter((s) => s.builtin));
    for (const s of skills)
      items.set(s.name, {
        name: s.name,
        description: s.description,
        source: s.builtin ? "内置" : "机器",
      });
    for (const { name, description, owner } of members) {
      if (owner.kind === "team") items.set(name, { name, description, source: "团队" });
    }
    if (bot)
      for (const { name, description, owner } of members) {
        if (owner.kind === "bot" && owner.botId === bot.id)
          items.set(name, { name, description, source: "Bot 专属" });
      }
    return items;
  }
  const all = choices(targets[0]);
  for (const target of targets.slice(1)) {
    const available = choices(target);
    for (const [name, choice] of all) {
      const other = available.get(name);
      if (!other) all.delete(name);
      else if (choice.description !== other.description || choice.source !== other.source)
        all.set(name, { name, source: "多个 Bot", description: "各 Bot 使用自己可用的同名技能" });
    }
  }
  return [...all.values()];
}

/** 只在可发送技能命令的位置显示菜单。允许用中文描述搜索，不截获网址和文件路径。 */
export function activeSkill(
  value: string,
  caret: number,
  bots: readonly { name: string }[],
): ActiveMention | undefined {
  const start = skillCommandStart(value, bots);
  if (start >= caret || value[start] !== "/") return;
  const token = value.slice(start + 1, caret);
  const query = token.replace(/^skill:/, "");
  if (!/^[\p{L}\p{N}-]*$/u.test(query) || /^[^\s]*[/.]/.test(value.slice(caret))) return;
  return { start, query };
}

/** 替换当前命令，保留前面的提及、后面的参数，并把光标移到参数前。 */
export function applySkill(value: string, caret: number, skill: ActiveMention, name: string) {
  const insert = `/${name} `;
  return {
    value: value.slice(0, skill.start) + insert + value.slice(caret).replace(/^[^\s]*[ \t]?/, ""),
    caret: skill.start + insert.length,
  };
}
