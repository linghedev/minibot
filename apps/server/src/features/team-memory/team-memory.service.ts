/**
 * 团队记忆（PRD K-1、K-2，D6）的业务规则：读全文、Bot 追加一段或替换一段，改完往网页发 `changed: memory`。
 * 全文存在 `settings` 那一行里（`team-memory.repository.ts`），网页只读，只有 Bot 用 `team_memory` 工具改（`team-memory.tool.ts`）。
 *
 * 几个不明显的选择：
 * - 改动在一个事务里先锁住那一行再写，两个 Bot 同时改时后一个等前一个提交后读到新的全文，不会互相盖掉。
 * - 不限制大小（K-1）。
 * - `replace` 的规则和 runner 的 `edit` 工具一样：原文按字面匹配，必须恰好出现一次；没找到和出现多次分别报错，都不改。
 */
import type { TeamMemory } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { presentTeamMemory } from "./team-memory.presenter.ts";
import { lockTeamMemory, readTeamMemory, writeTeamMemory } from "./team-memory.repository.ts";

/**
 * 在全文末尾另起一段追加：和原文之间空一行，原文结尾多余的空行去掉。原文是空的（或只有空白）时就是这一段。
 * @returns 追加之后的全文
 */
export function appendParagraph(text: string, paragraph: string): string {
  const head = text.replace(/\s+$/, "");
  const tail = paragraph.trim();
  if (
    head.split(/\n\s*\n/).some((part) => part.trim() === tail) ||
    (!tail.includes("\n") && head.split("\n").some((line) => line.trim() === tail))
  )
    return text;
  return head ? `${head}\n\n${tail}` : tail;
}

/**
 * 把 `text` 里恰好出现一次的 `old` 换成 `replacement`。`replacement` 为空时是删掉那一段：两侧剩下的部分之间只留一个空行。
 * @returns 替换之后的全文
 * @throws `old` 没出现时抛 `AppError("not-found", …)`，出现不止一次时抛 `AppError("invalid", …)`，原因是给模型看的
 */
export function replaceOnce(text: string, old: string, replacement: string): string {
  const at = text.indexOf(old);
  if (at < 0)
    throw new AppError(
      "not-found",
      "团队记忆里没有找到要替换的原文，没有改动。先用 read 看现在的全文，原文要逐字一致",
    );
  const count = text.split(old).length - 1;
  if (count > 1)
    throw new AppError(
      "invalid",
      `要替换的原文在团队记忆里出现了 ${count} 次，没有改动。多带一些上下文，让它只出现一次`,
    );
  const before = text.slice(0, at);
  const after = text.slice(at + old.length);
  if (replacement !== "") return before + replacement + after;
  const left = before.replace(/\s+$/, "");
  const right = after.replace(/^\s+/, "");
  return left && right ? `${left}\n\n${right}` : left || right;
}

/** 一次改动：追加一段，或把恰好出现一次的原文换成新的。 */
export type TeamMemoryChange =
  | { action: "append"; text: string }
  | { action: "replace"; old: string; new: string };

/** 团队记忆这一层，见 `createTeamMemoryService`。 */
export type TeamMemoryService = ReturnType<typeof createTeamMemoryService>;

/**
 * 创建团队记忆这一层。一个 server 进程只建一个（`app.ts`）。
 * @param deps `events` 用来在改动之后发 `changed: memory`
 */
export function createTeamMemoryService({ db, events }: { db: Db; events: Events }) {
  return {
    /** 网页看的团队记忆（`GET /api/memory`）：全文、大小和最后一次改动。 */
    async get(): Promise<TeamMemory> {
      return presentTeamMemory(await readTeamMemory(db));
    },

    /** 团队记忆的全文，`team_memory` 的 `read` 用。 */
    async text(): Promise<string> {
      return (await readTeamMemory(db))?.teamMemory ?? "";
    },

    /**
     * 改团队记忆：在事务里锁住那一行改，记下改动的 Bot 和时间，提交后发 `changed: memory`。
     * @param botId 改它的 Bot
     * @returns 当前全文和是否发生改动，重复追加同一段不更新修改人和时间
     * @throws `replace` 的原文没找到或出现多次时抛 `AppError`，这时不改、不发事件
     */
    async change(
      botId: string,
      change: TeamMemoryChange,
    ): Promise<{ text: string; changed: boolean }> {
      const result = await db.transaction(async (tx) => {
        const current = await lockTeamMemory(tx);
        const next =
          change.action === "append"
            ? appendParagraph(current, change.text)
            : replaceOnce(current, change.old, change.new);
        if (next === current) return { text: current, changed: false };
        await writeTeamMemory(tx, { text: next, botId, at: new Date() });
        return { text: next, changed: true };
      });
      if (result.changed) events.publish({ type: "changed", resource: "memory" });
      return result;
    },
  };
}
