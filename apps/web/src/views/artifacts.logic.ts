/** 产物类型与逐行对比。长文件只比较公共前后缀之间的部分，限制对照表的内存。 */
import type { ArtifactVersion } from "@minibot/protocol/api";

/** 表格、报告和归档文档按扩展名识别，不依赖浏览器能否预览。 */
export function artifactType({ content, title }: ArtifactVersion) {
  if (content.kind === "doc" || content.file.preview === "mdoc") return "Minibot Doc";
  if (/\.(csv|tsv|xlsx?|ods)$/i.test(title)) return "表格";
  if (content.file.preview === "image") return "图片";
  if (/\.pdf$/i.test(title)) return "PDF";
  if (/\.(docx?|md|html?|odt)$/i.test(title)) return "文档";
  return content.file.preview === "text" ? "文本" : "其他文件";
}

/** 仅输出变动行。超过两百万格时将变更区段整体列为替换。 */
export function lineChanges(before: string, after: string) {
  const a = before.split(/\r?\n/),
    b = after.split(/\r?\n/);
  let i = 0,
    j = 0,
    m = a.length,
    n = b.length;
  while (i < m && j < n && a[i] === b[j]) {
    i++;
    j++;
  }
  while (m > i && n > j && a[m - 1] === b[n - 1]) {
    m--;
    n--;
  }
  const start = i,
    width = n - j + 1,
    size = (m - i + 1) * width;
  const table = size <= 2000000 ? new Uint32Array(size) : undefined;
  const at = (x: number, y: number) => (x - start) * width + y - start;
  if (table)
    for (let x = m - 1; x >= i; x--)
      for (let y = n - 1; y >= j; y--)
        table[at(x, y)] =
          a[x] === b[y]
            ? 1 + table[at(x + 1, y + 1)]!
            : Math.max(table[at(x + 1, y)]!, table[at(x, y + 1)]!);
  const removed: string[] = [],
    added: string[] = [];
  while (i < m || j < n) {
    if (table && i < m && j < n && a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (i < m && (j === n || !table || table[at(i + 1, j)]! >= table[at(i, j + 1)]!)) {
      removed.push("− " + (i + 1) + "  " + a[i]);
      i++;
    } else {
      added.push("+ " + (j + 1) + "  " + b[j]);
      j++;
    }
  }
  return { removed, added };
}
