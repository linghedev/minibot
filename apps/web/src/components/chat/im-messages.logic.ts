/** 群聊发送摘要按平台回执生成，和任务本身的成功或失败无关。 */
import { imLabel, type ImDraft, type ImReceipt } from "@minibot/protocol/api";

/** 草稿和外部会话的往来记录使用同一份送达状态。 */
export const receiptStates = {
  queued: "发送中",
  sending: "发送中",
  sent: "已发送",
  failed: "发送失败",
  retry: "发送失败，正在重试",
  cancelled: "已取消发送",
  unknown: "送达未知",
};

/** 成员确认只表示已经排队，平台接受后才能显示已发送。 */
export function draftStatus(draft: ImDraft) {
  if (draft.state === "pending") return "待确认";
  if (draft.state === "expired") return "已失效";
  if (draft.state === "cancelled") return "已取消";
  return draft.receipt ? receiptStates[draft.receipt.state] : "已确认";
}

/** 同一个目标可能有多条分片和文件，只有全部送达时才展示发送成功。收起时仅省略单个群自动回复的话题。 */
export function deliverySummary(records: readonly ImReceipt[], compact = false) {
  const states = new Set(records.map((r) => r.state));
  if (states.has("unknown")) return "送达未知";
  if (states.has("failed")) return "发送失败";
  if (states.has("retry")) return "发送失败，正在重试";
  if (states.has("queued") || states.has("sending")) return "发送中";
  if (states.has("cancelled")) return states.has("sent") ? "部分发送已取消" : "已取消发送";
  const first = records[0];
  if (!first) return "仅在网页显示";
  const count = new Set(records.map((r) => r.place.placeId)).size;
  const place =
    compact && first.place.group && records.every((r) => r.kind === "reply")
      ? { ...first.place, topic: "" }
      : first.place;
  const dest = count === 1 ? imLabel(place) : count + " 个会话";
  if (records.every((r) => r.kind === "status")) return "正文留在网页，" + dest + "只收到处理提示";
  return "已发回" + dest;
}
