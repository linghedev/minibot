/**
 * 工作环境和 server 的公开结果共用分页格式。字符位置按 JavaScript 字符串下标，调用者沿用 nextOffset，
 * 不用自己算代理对的长度。记录模式只返回完整的 JSON 项，超长单项可改用字符模式。
 */
import { z } from "zod";

/** 结果引用的保留期，过期立即拒绝读取，写入时回收旧数据。 */
export const RESULT_TTL = 7 * 24 * 60 * 60 * 1000;

/** 每个 Bot 的每个会话在每端各保留的公开结果字节数。 */
export const RESULT_QUOTA = 64 * 1024 * 1024;

/** 单个会话在每端分别保留的结果条数上限。 */
export const RESULT_COUNT = 128;

/** 回读只接受编号，不接受文件名或网址。query 匹配原文，和按记录读取互斥。 */
export const readResultSchema = z
  .strictObject({
    id: z.string().regex(/^[a-zA-Z0-9_-]{1,128}$/),
    offset: z.number().int().nonnegative().optional(),
    limit: z.number().int().min(1).max(8000).optional(),
    query: z.string().trim().min(1).max(256).optional(),
    unit: z.enum(["char", "record"]).optional(),
    queryIndex: z.number().int().nonnegative().optional(),
    urlIndex: z.number().int().nonnegative().optional(),
  })
  .refine(
    (v) =>
      !(v.query && v.unit === "record") &&
      !(v.urlIndex !== undefined && v.queryIndex !== undefined),
    "查询条件不能同时使用",
  );

/** read_result 的参数。 */
export type ReadResultArgs = z.infer<typeof readResultSchema>;

function structure(text: string) {
  if (!/^\s*[[{]/.test(text)) return;
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    // 混合文本仍可按字符回读。
    return;
  }
  const meta: Record<string, string | number | boolean | null> = {};
  let list: { path: string; items: unknown[] } | undefined;
  let priority = -1;
  const queue = [{ path: "$", value }];
  for (let n = 0; n < 32 && queue[n]; n++) {
    const item = queue[n]!;
    if (Array.isArray(item.value)) {
      // 元数据和标签可能排在真正的记录之前。仍需访问兄弟节点里的 pageInfo。
      const score = /[.](products|items|edges|nodes|results|hits|records)$/i.test(item.path)
        ? 2
        : /[.](data|structuredContent)$/i.test(item.path)
          ? 1
          : 0;
      if (score > priority) {
        priority = score;
        list = { path: item.path, items: item.value };
      }
      continue;
    }
    if (item.value === null || typeof item.value !== "object") continue;
    for (const [key, field] of Object.entries(item.value)) {
      if (
        /^(next_?cursor|has_?more|total(_?count)?|endCursor|hasNextPage|count|next)$/i.test(key) &&
        (field === null ||
          typeof field === "boolean" ||
          typeof field === "number" ||
          (typeof field === "string" && field.length <= 512))
      )
        meta[key] = field;
      if (field && typeof field === "object" && queue.length < 32 && key.length < 128)
        queue.push({ path: `${item.path}.${key}`, value: field });
    }
  }
  return { meta, list };
}

function endOf(text: string, index: number) {
  return index < text.length && /[\uDC00-\uDFFF]/.test(text[index]!)
    ? index + 1
    : Math.min(text.length, index);
}

/** 从指定位置取一段结果，手动指定的起点和分页终点都不切开 UTF-16 代理对。 */
export function resultTextRange(text: string, offset: number, length: number) {
  const start = offset > 0 && /[\uDC00-\uDFFF]/.test(text[offset] ?? "") ? offset - 1 : offset;
  const end = endOf(text, offset + length);
  return { start, end, content: text.slice(start, end) };
}

/** 文本只给摘录，原始长度、位置和上游游标单列，避免把截断的 JSON 当成完整对象。 */
export function resultPreview(
  id: string,
  text: string,
  budget = 4000,
  fingerprint?: string,
): string {
  const data = structure(text);
  const end = endOf(text, budget);
  const records = data?.list;
  return JSON.stringify({
    resultId: id,
    ...(fingerprint && { fingerprint }),
    length: text.length,
    ...(records && { recordPath: records.path, records: records.items.length }),
    ...(data && Object.keys(data.meta).length && { pagination: data.meta }),
    nextOffset: end < text.length ? end : null,
    read: "用 read_result 按 id 和 offset 继续，或用 query 检索。上游的下一页需另行调用原工具。",
    excerpt: text.slice(0, end),
  });
}

/**
 * 从已核准访问的结果中读一页。关键词定位到第一个匹配，nextOffset 可继续找下一个匹配。
 * @throws 位置越界或没有可按记录读取的数组
 */
export function readResultPage(text: string, args: ReadResultArgs): string {
  const { id, offset = 0, query } = args;
  if (args.unit === "record") {
    const data = structure(text);
    if (!data?.list) throw new Error("没有可分页的记录数组，请按字符读取。");
    const { items, path } = data.list;
    if (offset > items.length) throw new Error("记录位置超出范围。");
    const records: unknown[] = [];
    let remaining = 8000;
    for (const item of items.slice(offset, offset + Math.min(args.limit ?? 10, 100))) {
      remaining -= JSON.stringify(item).length + 1;
      if (remaining < 0) break;
      records.push(item);
    }
    const next = offset + records.length;
    if (!records.length && next < items.length)
      throw new Error("这条记录超过单页长度，请用 query 查找字段，按字符分段读取。");
    return JSON.stringify({
      id,
      unit: "record",
      path,
      offset,
      total: items.length,
      nextOffset: next < items.length ? next : null,
      pagination: data.meta,
      records,
    });
  }
  if (offset > text.length) throw new Error("读取位置超出范围。");
  const found = query ? text.indexOf(query, offset) : offset;
  if (found < 0) return JSON.stringify({ id, matched: false, nextOffset: null });
  const limit = Math.max(args.limit ?? 4000, query?.length ?? 0);
  const position = query
    ? Math.max(0, found - Math.min(240, Math.floor((limit - query.length) / 2)))
    : offset;
  const { start, end, content } = resultTextRange(text, position, limit);
  const next = query ? found + query.length : end;
  return JSON.stringify({
    id,
    unit: "char",
    offset: start,
    length: text.length,
    ...(query && { matchOffset: found }),
    nextOffset: next < text.length ? next : null,
    text: content,
  });
}
