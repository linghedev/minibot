/** 公告编辑表单和已读确认共用的接口约定。时间为毫秒时间戳。 */
import { z } from "zod";

/** 截止时间只用于提醒，允许保留已经过去的时间。 */
export const announcementSchema = z.object({
  title: z.string().trim().min(1, "请填写标题").max(120, "标题最多 120 个字"),
  body: z.string().trim().min(1, "请填写正文").max(20000, "正文最多 20000 个字"),
  pinned: z.boolean(),
  deadline: z.number().int().min(0).max(253402300799999).nullable(),
});
/** 表单提交时包含全部可编辑字段。 */
export type AnnouncementDraft = z.infer<typeof announcementSchema>;
/** 只确认成员实际看到的版本。 */
export const announcementVersion = z.object({ version: z.number().int().positive() });
/** 名单仅发布者可见，不计发布者本人。 */
export type Announcement = AnnouncementDraft & {
  id: string;
  author: string;
  createdAt: number;
  updatedAt: number | null;
  version: number;
  archived: boolean;
  read: boolean;
  receipts: { id: string; name: string; read: boolean }[] | null;
};
