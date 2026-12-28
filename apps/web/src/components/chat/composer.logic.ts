/** 输入框里 @ 提及和 / 技能命令共用一组键盘操作。群聊的技能取决于消息里提到的 Bot。 */
import {
  findMentions,
  skillCommandStart,
  type GroupMention,
  type Skill,
  type PiCatalog,
} from "@minibot/protocol/api";

const BEFORE_AT = /[A-Za-z0-9._-]/;
const ASCII_NAME_CHAR = /[A-Za-z0-9_-]/;
const IN_NAME = /^[\p{L}\p{N}_-]*/u;
const SENTENCE_PUNCTUATION = /[，。；！？、,.!?;:(){}[\]]/u;
const ALL_BOTS = ["全体bot", "全部bot", "所有bot"];

/** 光标前正在输入的提及。`start` 是 `@` 的位置，`query` 是 `@` 和光标之间的文字。 */
export type ActiveMention = { start: number; query: string };

/** 点击提及按钮时保留选区外的文字，左右补空格，防止把光标右侧的正文识别成待替换的名字。 */
export function beginMention(value: string, start: number, end: number) {
  const before = value.slice(0, start);
  const after = value.slice(end);
  const prefix = /(?:^|[^A-Za-z0-9._-])[@＠]$/.test(before)
    ? before
    : before + (/\S$/.test(before) ? " @" : "@");
  return { value: prefix + (/^\S/.test(after) ? " " : "") + after, caret: prefix.length };
}

/**
 * 找出光标前正在输入的提及。识别中文输入法的全角 `＠`，查询里的空格须能匹配成员名称。
 * @returns 不在输入提及时返回 undefined
 */
export function activeMention(
  value: string,
  caret: number,
  candidates: readonly { name: string }[] = [],
): ActiveMention | undefined {
  const before = value.slice(0, caret);
  const at = Math.max(before.lastIndexOf("@"), before.lastIndexOf("＠"));
  if (at < 0 || BEFORE_AT.test(before[at - 1] ?? "")) return undefined;
  const query = before.slice(at + 1);
  if (query.trim() !== query) return undefined;
  if (
    (/\s/.test(query) || SENTENCE_PUNCTUATION.test(query)) &&
    !candidates.some(({ name }) => name.toLowerCase().includes(query.toLowerCase())) &&
    !ALL_BOTS.some((label) => label.includes(query.toLowerCase().replaceAll(" ", "")))
  )
    return undefined;
  return { start: at, query };
}

/**
 * 用选中的名称替换整段提及，保留后面的正文和换行。全选时每个 Bot 插入真实名称。
 * @param bots 现有 Bot 名称，包括本次没有列在选单里的 Bot，用于识别长名称和全选后紧随的正文
 * @returns 替换后的文字和新的光标位置
 */
export function applyMention(
  value: string,
  caret: number,
  mention: ActiveMention,
  name: string | readonly string[],
  bots: readonly { name: string }[] = [],
) {
  const from = mention.start + 1;
  const afterCaret = value.slice(caret);
  let end = caret + (IN_NAME.exec(afterCaret)?.[0].length ?? 0);
  let knownEnd = 0;
  for (const bot of bots) {
    const next = from + bot.name.length;
    if (next < caret || next <= knownEnd) continue;
    if (value.slice(from, next).toLowerCase() !== bot.name.toLowerCase()) continue;
    if (ASCII_NAME_CHAR.test(bot.name.at(-1) ?? "") && ASCII_NAME_CHAR.test(value[next] ?? ""))
      continue;
    knownEnd = next;
  }
  if (knownEnd) end = knownEnd;

  const names = typeof name === "string" ? [name] : name;
  const insert = names.map((item) => `@${item}`).join(" ");
  const rest = value.slice(end);
  const space = /^[ \t]/.test(rest) ? "" : " ";
  const tail = `${space}${rest}`;
  const last = names.at(-1);
  // 正文可能恰好把末尾的短名称补成另一个 Bot 的名字，换行保留选中的 Bot。
  const resolvedLast =
    rest &&
    last &&
    findMentions(
      `@${last}${tail.split("@", 1)[0] ?? ""}`,
      bots.map((bot) => ({ id: bot.name, name: bot.name })),
    )[0];
  const suffix =
    resolvedLast && resolvedLast.toLowerCase() !== last?.toLowerCase() ? `\n${rest}` : tail;
  return {
    value: value.slice(0, mention.start) + insert + suffix,
    caret: mention.start + insert.length + 1,
  };
}

/** 选单插入的称呼依次用一个空格隔开，位置相对于未修剪的输入框文本。 */
export function insertedMentions(
  start: number,
  entries: readonly { kind: "bot" | "member"; id: string; name: string }[],
): GroupMention[] {
  return entries.map(({ kind, id, name }) => {
    const end = start + 1 + name.length;
    const item = { kind, id, start, end };
    start = end + 1;
    return item;
  });
}

/** 按名称查找，优先展示完全匹配和前缀匹配；全选只展开群内 Bot。 */
export function mentionChoices<T extends { name: string }>(
  candidates: readonly T[],
  query: string,
  mentionAll: boolean | undefined,
): { matches: T[]; everyone: string[] | undefined } {
  const lower = query.toLowerCase();
  function rank(name: string) {
    const candidate = name.toLowerCase();
    return candidate === lower ? 0 : candidate.startsWith(lower) ? 1 : 2;
  }
  return {
    matches: candidates
      .filter(({ name }) => name.toLowerCase().includes(lower))
      .toSorted((a, b) => rank(a.name) - rank(b.name)),
    everyone:
      mentionAll &&
      candidates.length >= 2 &&
      ALL_BOTS.some((label) => label.includes(lower.replaceAll(" ", "")))
        ? candidates.map(({ name }) => name)
        : undefined,
  };
}

/** 与群聊派发顺序一致。扫描全队的名字后再检查群成员，避免把群外的长名称误认成群内的短名称。 */
export function composerRecipients(
  text: string,
  bots: readonly { id: string; name: string }[],
  {
    botId,
    leadBotId,
    quotedBotId,
    quotedNonBot,
    mentions,
    members,
  }: {
    botId: string | undefined;
    leadBotId: string | undefined;
    quotedBotId: string | undefined;
    quotedNonBot?: boolean;
    mentions?: readonly GroupMention[] | undefined;
    members: ReadonlySet<string>;
  },
): { targets: string[]; issue?: "unmatched" | "former"; outside?: string } {
  if (botId) return { targets: [botId] };
  const mentioned = mentions
    ? [...new Set(mentions.filter((entry) => entry.kind === "bot").map((entry) => entry.id))]
    : findMentions(text, bots);
  const outside = mentioned.find((id) => !members.has(id));
  if (outside !== undefined) return { targets: [], outside };
  if (mentioned.length) return { targets: mentioned };
  if (mentions?.length) return { targets: [] };
  // 找不到的名字可能是旧名称；此时服务端也不会改派给引用的 Bot 或负责人。
  if (/(?:^|[^A-Za-z0-9._-])@[^\s@]/.test(text)) return { targets: [], issue: "unmatched" };
  if (quotedBotId !== undefined)
    return members.has(quotedBotId) ? { targets: [quotedBotId] } : { targets: [], issue: "former" };
  if (quotedNonBot) return { targets: [] };
  return { targets: leadBotId && members.has(leadBotId) ? [leadBotId] : [] };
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
        source: s.builtin ? "内置" : "工作环境",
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
