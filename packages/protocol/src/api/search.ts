/** 全局搜索只传命中片段和原文定位信息，成果复用下载接口的预览描述。 */
import type { z } from "zod";
import type { FileRef } from "./files.ts";
import { searchMessagesQuerySchema } from "./messages.ts";

/** 首屏搜索全站，传入上一页的消息编号时仅继续查找更早的消息。 */
export const globalSearchSchema = searchMessagesQuerySchema.pick({ q: true, before: true });

/** 从请求中取得去掉首尾空白的关键词。 */
export type GlobalSearchQuery = z.infer<typeof globalSearchSchema>;

/** 作者编号带来源前缀，区分同名成员和 Bot。 */
export type SearchSource = {
  id: string;
  title: string;
  context: string;
  author: string;
  authorKey: string;
  at: number;
} & (
  | { kind: "direct" | "group"; target: string }
  | { kind: "doc" | "skill" }
  | { kind: "file"; file: FileRef }
);

/** 每条原文只显示一个匹配片段。 */
export type SearchHit = SearchSource & { snippet: string };

/** 建议只取自可见内容，点击后可直接发起新查询。 */
export type SearchResults = { items: SearchHit[]; suggestions: string[]; before?: string };
