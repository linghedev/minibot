/**
 * 技能（D4）：网页上只读，只能由 Bot 用 `skill` 工具安装和维护。技能和连接共用的归属 `Owner` 也在这里。
 */

import { z } from "zod";
import { skillNameSchema } from "#common/pi.ts";

/**
 * 跳过开头的空白和连续的群聊提及，找到可以写技能命令的位置。Bot 名可能含空格，优先匹配长名字。
 * 输入框和 server 共用这个位置，保证普通句子里的路径不会触发命令。
 */
export function skillCommandStart(text: string, bots: readonly { name: string }[]): number {
  let at = text.length - text.trimStart().length;
  while (text[at] === "@") {
    let end = at;
    for (const { name } of bots) {
      const next = at + 1 + name.length;
      if (
        name &&
        next > end &&
        /\s/.test(text[next] ?? "") &&
        text.slice(at + 1, next).toLowerCase() === name.toLowerCase()
      )
        end = next;
    }
    if (end === at) break;
    at = text.length - text.slice(end).trimStart().length;
  }
  return at;
}

/** 只认正文开头的 `/名称` 或 `/skill:名称`。是否有这条技能由每台 runner 按当前 Bot 的清单判断。 */
export function skillCommand(text: string, bots: readonly { name: string }[]): string | undefined {
  const start = skillCommandStart(text, bots);
  const match = /^\/(?:skill:)?(\S+)(?:\s|$)/.exec(text.slice(start));
  return match ? skillNameSchema.safeParse(match[1]).data : undefined;
}

/**
 * 技能和连接的归属：团队共享的（所有 Bot 都能用），或者某个 Bot 自己的（只有它能用）。同名时 Bot 自己的优先。
 * 这不是权限，只是谁用得到（原则 3）。
 */
export type Owner = { kind: "team" } | { kind: "bot"; botId: string };

/** 技能里的一个文件。`path` 是相对技能文件夹的路径，用 `/` 分隔（如 `scripts/check.sh`）；`text` 为真时可以在网页上看内容。 */
export type SkillFile = { path: string; size: number; text: boolean };

/**
 * 一条技能（D4，Agent Skills 约定，规则见 PRD 6.2 节）：一个文件夹，里面必有 `SKILL.md`。只能由 Bot 用 `skill` 工具安装和维护，
 * 网页只读。`name`、`description` 取自 `SKILL.md` 的 frontmatter；`files` 含 `SKILL.md` 本身，按路径排序；
 * `size` 是全部文件的字节数之和。`updatedBy` 是最后安装（覆盖）它的 Bot，那个 Bot 被删了时没有。
 */
export type Skill = {
  id: string;
  name: string;
  description: string;
  owner: Owner;
  files: SkillFile[];
  size: number;
  updatedAt: number;
  updatedBy?: string;
};

/**
 * `GET /api/skills/:id` 的响应：技能加上 `SKILL.md` 的内容。`frontmatter` 是开头 `---` 之间的 YAML 原文，
 * `body` 是之后的 Markdown 正文（网页渲染它）。frontmatter 里约定以外的字段原样保留在 `frontmatter` 里，server 不解释。
 */
export type SkillDetail = Skill & { frontmatter: string; body: string };

/** `GET /api/skills/:id/file` 的查询参数：`path` 是 `SkillFile.path`。 */
export type SkillFileQuery = { path: string };

/**
 * 技能里一个文件的内容。文本文件带 `text`（超过 1 MB 的只带前 1 MB，`truncated` 为真）；不是文本的没有 `text`，网页只显示大小。
 */
export type SkillFileContent = { path: string; size: number; text?: string; truncated?: true };

/** 技能草案的成员决定。expected 指向成员核对过的版本，空值表示该归属下应当没有同名技能。 */
export const draftDecisionSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("save"),
    owner: z.enum(["bot", "team"]),
    expected: z.string().max(128).nullable(),
  }),
  z.strictObject({ action: z.literal("discard") }),
  z.strictObject({ action: z.literal("undo") }),
]);

/** 提交给草案确认接口的操作。 */
export type DraftDecision = z.infer<typeof draftDecisionSchema>;

/** 对话里的技能草案。原有版本的文件仅用于事务内撤销，不交给浏览器。 */
export type SkillDraft = {
  id: string;
  name: string;
  botId: string;
  content: string;
  state: "pending" | "saved" | "discarded" | "undone";
  owner: "bot" | "team" | null;
  current: { bot: string | null; team: string | null };
  replaced: boolean;
  version: number | null;
  canUndo: boolean;
};
