/**
 * 资料库里，文件和文档都有自己的游标。合并时只显示两边都已读过的时间段，
 * 下次只翻较新的一边，避免先列出旧资料，翻页后再从中间插入新资料。
 */
import type { Deliverable, DocSummary } from "@minibot/protocol/api";

type Entry = { at: number; file: Deliverable } | { at: number; doc: DocSummary };
function docTime(doc: DocSummary) {
  return doc.trashedAt ?? doc.deliveredAt ?? doc.updatedAt;
}

/** 已翻到末尾的一边不再限制另一边。相同时两边都翻，不以时间充当唯一键。 */
export function libraryEntries(
  files: readonly Deliverable[],
  docs: readonly DocSummary[],
  moreFiles = false,
  moreDocs = false,
) {
  const endFiles = moreFiles && files.length ? files.at(-1)!.createdAt : 0;
  const endDocs = moreDocs && docs.length ? docTime(docs.at(-1)!) : 0;
  const floor = Math.max(endFiles, endDocs);
  const all: Entry[] = [
    ...files.map((file) => ({ at: file.createdAt, file })),
    ...new Map(docs.map((doc) => [doc.id, { at: docTime(doc), doc }])).values(),
  ];
  return {
    entries: all.filter((item) => item.at >= floor).toSorted((a, b) => b.at - a.at),
    loadFiles: moreFiles && endFiles >= endDocs,
    loadDocs: moreDocs && endDocs >= endFiles,
  };
}
