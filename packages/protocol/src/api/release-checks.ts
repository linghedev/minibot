/** 团队发布检查。计划日期按日历日保存，勾选和结束时间由服务端记录。 */
import { z } from "zod";

/** 新建清单时按此顺序复制，修改清单不会影响模板。 */
export const releaseTemplate = [
  "编写变更说明",
  "确认测试通过",
  "核对数据库迁移步骤",
  "准备回滚方案",
];

const title = z.string().trim().min(1, "请填写标题").max(120, "标题最多 120 个字符");
const fields = z.object({
  title,
  required: z.boolean(),
  note: z.string().trim().max(2000, "备注最多 2000 个字符"),
});
const target = z.object({ id: z.uuid(), revision: z.int().nonnegative() });
const item = target.extend({ itemId: z.uuid() });

/** 每次只改一份清单，版本过期时先让成员查看最新内容。 */
export const releaseChangeSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("create"),
    title,
    date: z.iso.date("请选择计划发布日期"),
    template: z.boolean(),
  }),
  target.extend({ kind: z.literal("add"), fields }),
  item.extend({ kind: z.literal("edit"), fields }),
  item.extend({ kind: z.literal("remove") }),
  item.extend({ kind: z.literal("check"), done: z.boolean() }),
  target.extend({ kind: z.literal("finish") }),
]);
/** 勾选人取自登录会话，客户端只提交目标状态。 */
export type ReleaseChange = z.infer<typeof releaseChangeSchema>;
/** 保留勾选时的姓名，成员改名不改历史记录。 */
export type ReleaseItem = z.infer<typeof fields> & {
  id: string;
  checked: { id: string; name: string; at: number } | null;
};
/** 结束后只读，时间均为毫秒时间戳。 */
export type ReleaseCheck = {
  id: string;
  title: string;
  date: string;
  revision: number;
  items: ReleaseItem[];
  finishedAt: number | null;
};
