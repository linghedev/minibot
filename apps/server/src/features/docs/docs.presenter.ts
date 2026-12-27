/**
 * 阅读器和 Bot 的轻量返回值。库列表不给正文、记录、账号或分享密钥，
 * 提交回执只含改变对象的新版本，历史和变更流另按需读取。
 */
import type { Delta, DocSnapshot } from "@minibot/doc";
import type { DocSummary } from "@minibot/protocol/api";
import type { DocumentRecord } from "./docs.repository.ts";

/** 稳定链接对应同一条资料，正式报告另带发布序号。 */
export function presentDoc(
  row: Omit<
    DocumentRecord,
    "manifest" | "createdAt" | "access" | "creationKey" | "creationHash"
  > & { title: string; summary: string },
): DocSummary {
  return {
    id: row.id,
    title: row.title,
    summary: row.summary,
    seq: row.seq,
    botId: row.botId,
    botName: row.botName,
    maintainer: row.maintainer,
    deliveredAt: row.deliveredAt?.getTime() ?? null,
    updatedAt: row.updatedAt.getTime(),
    trashedAt: row.trashedAt?.getTime() ?? null,
  };
}

/** 不会在回执中把提交的正文或者几百条记录再发回模型。 */
export function patchReceipt(docId: string, seq: number, delta: Delta) {
  return {
    docId,
    seq,
    nodes: Object.fromEntries(
      Object.entries(delta.nodes).map(([key, item]) => [key, item?.version ?? null]),
    ),
    rows: Object.fromEntries(
      Object.entries(delta.rows).map(([key, rows]) => [
        key,
        Object.fromEntries(Object.entries(rows).map(([id, row]) => [id, row?.version ?? null])),
      ]),
    ),
  };
}

/** 创建和预检返回基本规模和可发现的动作，完整结构由大纲工具提供。 */
export function describe(doc: DocSnapshot) {
  return {
    docId: doc.docId,
    seq: doc.seq,
    title: doc.title,
    nodes: Object.keys(doc.nodes).length,
    datasets: Object.keys(doc.datasets),
    components: Object.keys(doc.components),
    actions: Object.keys(doc.actions),
  };
}
