/** 团队成员对在线正文的讨论。批注不增加正文版本号，复用文档变更通知刷新其他读者。 */
import { randomUUID } from "node:crypto";
import { findMentions } from "@minibot/protocol/api";
import type { ApiBody, DocComment, Member } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Events } from "#core/ws/events.ts";
import { active } from "./validation.ts";
import { docRepo } from "./docs.repository.ts";
import { commentRepo } from "./comments.repository.ts";

/** 创建时检查选文版本，回复和状态变更只依赖批注本身。 */
export function createCommentsService(db: Db, events: Events) {
  return {
    async list(id: string) {
      active(await docRepo.get(db, id));
      return commentRepo.list(db, id);
    },
    async write(id: string, member: Member, input: ApiBody<"POST /api/docs/:id/comments">) {
      const { thread: saved, seq } = await db.transaction(async (tx) => {
        const doc = await docRepo.get(tx, id, true);
        active(doc);
        let thread: DocComment;
        if (input.op === "create") {
          const { anchor } = input;
          if (doc.seq !== anchor.seq) throw new AppError("conflict", "正文已更新，请重新选择文字");
          const node = await docRepo.node(tx, id, anchor.nodeId);
          if (node?.type !== "Markdown") throw new AppError("invalid", "请选择正文段落");
          thread = { id: randomUUID(), anchor, resolved: false, messages: [] };
        } else {
          const found = await commentRepo.get(tx, id, input.id);
          if (!found) throw new AppError("not-found", "找不到批注");
          thread = found;
        }
        if (input.op === "resolve") thread.resolved = input.resolved;
        else {
          if (thread.resolved) throw new AppError("conflict", "请先重新打开批注");
          const mentions: { members: string[]; bots: string[] } = { members: [], bots: [] };
          if (input.text.includes("@")) {
            const picked = input.picked ?? [];
            const candidates = (await commentRepo.candidates(tx)).toSorted(
              (a, b) => picked.lastIndexOf(b.id) - picked.lastIndexOf(a.id),
            );
            const ids = findMentions(input.text, candidates);
            for (const item of candidates)
              if (ids.includes(item.id)) mentions[item.kind].push(item.id);
          }
          thread.messages.push({
            mentions,
            id: randomUUID(),
            author: member.name,
            memberId: member.id,
            time: Date.now(),
            text: input.text,
          });
        }
        await commentRepo.save(tx, id, thread);
        return { thread, seq: doc.seq };
      });
      events.publish({ type: "doc.changed", docId: id, seq });
      return saved;
    },
  };
}
