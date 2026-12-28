/** 周报使用团队当地的日历日期，来源只保存站内资源标识。 */
import { z } from "zod";

/** 起始日计入所选的七天。 */
export const weekSchema = z.object({
  start: z.iso
    .date({ error: "请选择有效的开始日期" })
    .refine((date) => date >= "1000-01-01" && date <= "9999-12-24", "日期超出范围"),
});

const id = z
  .string()
  .regex(/^[a-zA-Z0-9_-]+$/)
  .max(200);
const source = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("chat"), id, message: id }),
  z.object({ kind: z.literal("bot"), id, message: id }),
  z.object({ kind: z.literal("file"), id }),
  z.object({ kind: z.literal("doc"), id, seq: z.int().nonnegative().optional() }),
]);
/** 页面和导出文件共用的栏目顺序。 */
export const weeklySections = ["本周完成", "本周决策", "进行中与逾期", "下周跟进"] as const;
/** 保存前允许移除、改写或手动添加无来源的条目。 */
export const weeklySchema = weekSchema.extend({
  items: z
    .array(
      z.object({
        section: z.enum(weeklySections),
        text: z.string().trim().min(1, "请填写或移除空白条目").max(2000, "每条最多 2000 字"),
        source: source.optional(),
      }),
    )
    .min(1, "请至少添加一条内容"),
});
/** 草稿只在成员确认时写入。 */
export type WeeklyDraft = z.infer<typeof weeklySchema>;
/** 历史列表不加载正文，署名保留保存时的名字。 */
export type WeeklySummary = { id: string; start: string; author: string; createdAt: number };
/** 每次确认生成一个独立链接。 */
export type WeeklyReport = WeeklySummary & WeeklyDraft;
