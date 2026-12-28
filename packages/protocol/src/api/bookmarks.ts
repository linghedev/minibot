/** 书签表单和接口共用的字段。只有新建时可以关联原消息。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 允许团队内网地址，限定为浏览器可直接打开的网页。 */
export const bookmarkBodySchema = z.object({
  title: textField("标题", { max: 200 }),
  url: textField("网址", { max: 8192 }).refine(
    (value) => /^https?:\/\/[^\s]+$/i.test(value) && URL.canParse(value),
    "请填写以 http:// 或 https:// 开头的有效网址",
  ),
  description: textField("说明", { min: 0, max: 2000 }),
  category: textField("分类", { min: 0, max: 60 }),
});
/** 新建时可以附上对话中的消息编号。 */
export const createBookmarkBodySchema = bookmarkBodySchema.extend({
  messageId: textField("消息编号", { max: 100 }).optional(),
});
/** 编辑时完整替换四个表单字段。 */
export type BookmarkBody = z.infer<typeof bookmarkBodySchema>;
/** 新建书签的参数。 */
export type CreateBookmarkBody = z.infer<typeof createBookmarkBodySchema>;
/** 原消息仍在时，按所属对话选择群聊或 Bot 的地址。 */
export type Bookmark = BookmarkBody & {
  id: string;
  source: { messageId: string; chatId: string; botId: string | null } | null;
};
