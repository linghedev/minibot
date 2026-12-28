/** 设计稿只修改本页的示例草稿，刷新后恢复。 */
import { useState } from "react";
import type { DraftInbox } from "@minibot/protocol/api";
import { DraftsView } from "#views/drafts.tsx";
import { useDesign } from "./store.ts";

/** 模拟两种外发场景与处理记录，不连接任何平台。 */
export function DesignDrafts() {
  const s = useDesign();
  const [inbox, set] = useState<DraftInbox>(() => ({
    bots: s.bots.map(({ id, name }) => ({
      id,
      name,
      policy: { reply: true, notice: true, document: true },
    })),
    items: s.bots.slice(0, 2).map((b, i) => {
      const text = i
        ? "您好，试用期已延长到本月末，原来的邀请链接仍然有效。"
        : "周五下午三点发布新版，请各位在周四下班前补齐更新说明。";
      return {
        id: b.id,
        botId: b.id,
        botName: b.name,
        chatId: b.chatId,
        chatName: null,
        target: i ? "飞书私聊 · 林晓" : "飞书群「版本发布」",
        kind: i ? "reply" : "notice",
        text,
        state: "pending",
        history: [
          { at: Date.now() - 60000 * (i + 1), actor: b.name, actorId: b.id, action: "起草", text },
        ],
        files: [],
        receipts: [],
      };
    }),
  }));
  return (
    <DraftsView
      inbox={inbox}
      configure={async (id, policy) =>
        set({ ...inbox, bots: inbox.bots.map((b) => (b.id === id ? { ...b, policy } : b)) })
      }
      act={async (id, a) => {
        const next = structuredClone(inbox);
        const row = next.items.find((d) => d.id === id)!;
        if ("text" in a) row.text = a.text;
        const actor = s.members.find((m) => m.id === s.meId)!;
        row.history.push({
          at: Date.now(),
          actor: actor.name,
          actorId: actor.id,
          action: { edit: "修改", approve: "通过", discard: "丢弃", return: "退回" }[a.action],
          text: a.action === "return" ? a.note : row.text,
        });
        if (a.action === "discard") row.state = "discarded";
        if (a.action === "approve") {
          row.state = "approved";
          row.receipts = [{ state: "sent", reason: null }];
        }
        if (a.action === "return") {
          row.text =
            row.kind === "reply"
              ? "您好，您的试用期已延至月底，邀请链接不变。"
              : "请在周四下班前补齐更新说明。新版定于周五 15:00 发布。";
          row.history.push({
            at: Date.now(),
            actor: row.botName,
            actorId: row.botId,
            action: "重写",
            text: row.text,
          });
        }
        set(next);
      }}
    />
  );
}
