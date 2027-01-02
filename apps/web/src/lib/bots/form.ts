/** Bot 表单（新建、设置）里不涉及界面的部分：名称哪里不合规矩、有没有被占用，保存时该发哪些字段。 */
import type { Thinking } from "@minibot/protocol";
import { type Bot, createBotBodySchema, type UpdateBotBody } from "@minibot/protocol/api";
import { schemaProblem } from "#lib/form.ts";

/**
 * 名称哪里不合规矩（PRD N-3）：先按 `createBotBodySchema` 的 `name` 检查（空、超过 40 个字符、有 `@` 或换行等控制字符），
 * 原因是 server 的原文；新建和编辑是同一条规则（`updateBotBodySchema` 的 `name` 只是可以不写）。
 * 这些都合格了，再看是不是和别的 Bot 重名；重名时的原因和 server 拒绝时（409）的原文一样。
 * @param taken 别的 Bot 已经用掉的名称
 * @returns 合规矩时返回 `undefined`，否则是可以直接显示的一句话
 */
export function nameProblem(taken: Iterable<string>, name: string): string | undefined {
  return (
    schemaProblem(createBotBodySchema.shape.name, name) ??
    (nameTaken(taken, name) ? `已经有一个叫「${name.trim()}」的 Bot 了，换一个名称` : undefined)
  );
}

/**
 * `name` 是不是已经被用了。和 server 一样不区分大小写，不算首尾的空白。
 * 最终以 server 为准（重名时 409），这里只是让人在提交之前就看到。
 */
function nameTaken(taken: Iterable<string>, name: string): boolean {
  const wanted = name.trim().toLowerCase();
  for (const other of taken) if (other.trim().toLowerCase() === wanted) return true;
  return false;
}

/**
 * 「设置」表单保存时发给 server 的内容：只带改了的字段。
 * @param draft 表单里现在的值；`model` 为 `undefined` 表示用默认模型，发出去是 `null`
 */
export function botPatch(
  bot: Bot,
  draft: { name: string; prompt: string; model: string | undefined; thinking: Thinking },
): UpdateBotBody {
  const patch: UpdateBotBody = {};
  if (draft.name !== bot.name) patch.name = draft.name;
  if (draft.prompt !== bot.prompt) patch.prompt = draft.prompt;
  if (draft.model !== bot.model) patch.model = draft.model ?? null;
  if (draft.thinking !== bot.thinking) patch.thinking = draft.thinking;
  return patch;
}
