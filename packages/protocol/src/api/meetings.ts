/** 团队会议记录。原文独立保存，客户端只能逐条操作整理结果。 */
import { z } from "zod";

const plain = z.string().refine((value) => !value.includes("\0"), "请使用纯文本");
const field = z.string().trim().pipe(plain);
const content = field.refine((value) => value.length > 0, "请填写事项内容");
/** 保留原始换行和缩进，标题可由原文推断。 */
export const createMeetingSchema = z.object({
  title: field.refine((value) => value.length <= 120, "标题最多 120 个字符"),
  source: plain
    .refine((value) => !!value.trim(), "请粘贴或导入会议记录")
    .refine((value) => value.length <= 60000, "会议记录最多 60000 个字符"),
});
/** 导入文件和粘贴文字用同一接口。 */
export type CreateMeeting = z.infer<typeof createMeetingSchema>;
const item = z.object({
  kind: z.enum(["point", "decision", "task"]),
  text: content,
  owner: field,
  due: field,
});
/** 日期允许保留原文中的相对时间。 */
export type MeetingItem = z.infer<typeof item> & { id: string; confirmed: boolean; done: boolean };
/** 编辑只产生草稿，确认和完成都要单独提交。 */
export const reviewMeetingSchema = z.object({
  revision: z.int().nonnegative(),
  change: z.discriminatedUnion("action", [
    z.object({ action: z.literal("add"), item }),
    z.object({ action: z.literal("edit"), id: z.string(), item }),
    z.object({ action: z.enum(["delete", "confirm", "toggle"]), id: z.string() }),
  ]),
});
/** 版本取自最近读取的详情。 */
export type ReviewMeeting = z.infer<typeof reviewMeetingSchema>;
/** 详情包含未确认的草稿。 */
export type Meeting = CreateMeeting & {
  id: string;
  createdAt: number;
  revision: number;
  items: MeetingItem[];
};
/** 历史列表不含原文和草稿内容。 */
export type MeetingSummary = Pick<Meeting, "id" | "title" | "createdAt"> & {
  pending: number;
  records: MeetingItem[];
};
