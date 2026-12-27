/** 收发记录的网页字段。只输出内部地址编号和安全摘要，省略凭证、平台用户标识和回执原文。 */
import type { ImSource, ImReceipt, ImHistory, ImPlatform } from "@minibot/protocol/api";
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
    ...(d.runId && { runId: d.runId }),
    ...(d.messageId && { messageId: d.messageId }),
    ...(d.reason && { reason: d.reason }),
    ...(d.fileName && { file: d.fileName }),
  };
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
