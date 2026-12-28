/** 收发记录的网页字段。只输出内部地址编号和安全摘要，省略凭证、平台用户标识和回执原文。 */
import type { ImSource, ImReceipt, ImHistory, ImPlatform, ImDraft } from "@minibot/protocol/api";
import type { findDraft, pendingDrafts } from "./drafts.repository.ts";
import type { Place } from "./im.repository.ts";
import type { Delivery, history } from "./queue.repository.ts";

/** 外部名称只用于显示。 */
export function source(platform: ImPlatform, p: Place): ImSource {
  return {
    platform,
    placeId: p.id,
    group: p.group,
    name: p.name,
    ...(p.topic && { topic: p.topic }),
  };
}
/** 回执保留当时发送的内容。 */
export function receipt(d: Delivery): ImReceipt {
  return {
    id: d.id,
    place: d.source,
    text: d.text,
    time: d.createdAt.getTime(),
    state: d.state,
    kind: d.kind,
    ...(d.draftId && { draftId: d.draftId }),
    ...(d.runId && { runId: d.runId }),
    ...(d.messageId && { messageId: d.messageId }),
    ...(d.reason && { reason: d.reason }),
    ...(d.fileName && { file: d.fileName }),
  };
}
/** 确认后保留当时的账号、目标及回执，后续解除绑定不改变历史结果。 */
export function presentDraft(row: Awaited<ReturnType<typeof findDraft>>): ImDraft {
  const { draft, target, platform, participant, current, delivery } = row;
  return {
    id: draft.id,
    target,
    platform,
    participant,
    account: draft.account,
    name: draft.name,
    text: draft.text,
    revision: draft.revision,
    state: draft.state === "pending" && !current ? "expired" : draft.state,
    ...(draft.decidedBy && { decidedBy: draft.decidedBy }),
    ...(draft.decidedAt && { decidedAt: draft.decidedAt.getTime() }),
    ...(delivery && { receipt: receipt(delivery) }),
  };
}
/** 在途投递仅提示简报继续刷新，失败和结果不明的投递需回原消息核对。 */
export function draftSummary(row: Awaited<ReturnType<typeof pendingDrafts>>[number]) {
  const { id, botId, chatId, messageId, name, delivery } = row;
  const at = (row.decidedAt ?? row.createdAt).getTime();
  const state =
    delivery === null
      ? "pending"
      : delivery === "failed" || delivery === "unknown"
        ? delivery
        : "sending";
  return { id, botId, chatId, messageId, name, at, state } as const;
}
/** 只把实际外发内容加入原群历史。 */
export function timeline(rows: Awaited<ReturnType<typeof history>>): ImHistory[] {
  const list: ImHistory[] = [];
  for (const { message, name } of rows.incoming)
    if (message.source)
      list.push({
        id: message.id,
        messageId: message.id,
        time: message.createdAt.getTime(),
        sender: name ?? "已离开的成员",
        source: message.source,
        text: message.parts.map((p) => (p.kind === "text" ? p.text : "")).join("") || "附件",
      });
  for (const row of rows.outgoing)
    if (row.kind !== "progress")
      list.push({
        id: row.id,
        ...(row.messageId && { messageId: row.messageId }),
        time: row.createdAt.getTime(),
        sender: "Bot",
        source: row.source,
        text: row.fileName ?? row.text,
        receipt: receipt(row),
      });
  return list.toSorted((a, b) => a.time - b.time);
}
