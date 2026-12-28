/** 草稿按消息中的显式标记提取，确认后才参与查询。任务只带与本次问题匹配的有效记录。 */
import {
  messageText,
  type Decision,
  type DecisionDraft,
  type DecisionInput,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import {
  discussion,
  insertDecision,
  listDecisions,
  replaceDecision,
} from "./decisions.repository.ts";

function score(question: string, d: Decision) {
  const text = [d.project, d.conclusion, d.reason].join(" ").toLowerCase();
  const words = question.toLowerCase().match(/[a-z0-9_-]{2,}/gu);
  const pairs = Array.from(question.matchAll(/(?=(\p{Script=Han}{2}))/gu), (m) => m[1]!);
  return [...new Set([...(words ?? []), ...pairs])].filter((w) => w && text.includes(w)).length;
}

/** 由应用装配一次，网页操作和任务派发共享同一份记录。 */
export function createDecisionsService(db: Db) {
  async function list(active = false): Promise<Decision[]> {
    return (await listDecisions(db, active)).map(
      ({ chatId, botId, messageId, createdAt, replacedAt, ...row }) => ({
        ...row,
        createdAt: createdAt.getTime(),
        replacedAt: replacedAt?.getTime() ?? null,
        source:
          messageId && chatId
            ? (botId ? "/bots/" + botId : "/chats/" + chatId) + "?message=" + messageId
            : null,
      }),
    );
  }
  return {
    list,
    async draft(id: string): Promise<DecisionDraft> {
      const recent = await discussion(db, id);
      // 遇到上一条明确的结论就停止，避免把旧方案的链接和拍板人带入新草稿。
      const previous = recent.findIndex(
        (row, index) =>
          index > 0 &&
          /(?:^|[\n。；])\s*(?:最终决定|结论|决定|决策)[：:]/u.test(
            messageText({ parts: row.parts }),
          ),
      );
      const rows = previous < 0 ? recent : recent.slice(0, previous);
      const last = rows[0];
      if (!last) throw new AppError("not-found", "原消息已删除");
      const texts = rows.map((r) => messageText({ parts: r.parts }));
      const lines = texts
        .flatMap((t) => t.split(/[\n。；]/).toReversed())
        .map((s) => s.trim().replace(/^[-*#\s]+/, ""));
      const pick = (re: RegExp) =>
        lines
          .find((s) => re.test(s))
          ?.replace(re, "")
          .trim();
      const conclusion = pick(/^(?:最终决定|结论|决定|决策|就定|确定)[：:\s]*/u) || texts[0] || "";
      return {
        messageId: id,
        project: pick(/^项目[：:]\s*/u) || last.project || "",
        conclusion: conclusion.split(/[，,]因为/)[0]!,
        reason: pick(/^(?:原因|理由|因为)[：:\s]*/u) || conclusion.split(/[，,]因为/)[1] || "",
        maker: pick(/^(?:拍板人?|决策人)[：:]\s*/u) || last.author || "",
        links: [
          ...new Set(texts.flatMap((t) => t.match(/https?:\/\/[^\s，。；、）)>\]]+/gu) ?? [])),
        ],
        discussion: rows.map((r, i) => (r.author ? r.author + " · " : "") + texts[i]).toReversed(),
      };
    },
    async confirm(input: DecisionInput, name: string) {
      if (!(await db.transaction((tx) => insertDecision(tx, input, name))))
        throw new AppError("not-found", "原消息已删除");
    },
    async replace(id: string, target: string) {
      if (!(await db.transaction((tx) => replaceDecision(tx, id, target))))
        throw new AppError("conflict", "请选择另一条仍然有效的决策，刷新后重试");
    },
    async context(question: string) {
      return (await list(true))
        .map((d) => ({ d, rank: score(question, d) }))
        .filter((x) => x.rank > 0)
        .toSorted((a, b) => b.rank - a.rank)
        .slice(0, 4)
        .map(({ d }) =>
          JSON.stringify({
            项目: d.project,
            结论: d.conclusion,
            理由: d.reason.slice(0, 400),
            拍板人: d.maker,
            来源: d.source ?? "/decisions#" + d.id,
          }),
        )
        .join("\n");
    },
  };
}
/** 只通过服务确认和推翻决策。 */
export type DecisionsService = ReturnType<typeof createDecisionsService>;
