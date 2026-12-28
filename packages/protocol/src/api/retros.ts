/** 团队回顾以自然日划分迭代，匿名条目不携带提交人的标识。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 发起回顾时起止日都包含在内。 */
export const newRetroSchema = z
  .object({
    title: textField("回顾标题", { max: 100 }),
    start: z.iso.date("请选择开始日期"),
    end: z.iso.date("请选择结束日期"),
  })
  .refine((v) => v.start <= v.end, "结束日期不能早于开始日期");
/** 主持人由登录会话决定。 */
export type NewRetro = z.infer<typeof newRetroSchema>;
/** 分类的显示顺序也用于导出。 */
export const retroKinds = { good: "做得好的", improve: "要改进的", action: "行动项" } as const;
/** 新行动项默认待处理。 */
export const retroStates = { todo: "待处理", doing: "进行中", done: "已完成" } as const;
const kind = z.enum(["good", "improve", "action"], { error: "请选择分类" });

const text = textField("内容", { max: 2000 });
const version = z.int().nonnegative();
/** 追加条目允许并发，整理和确认只对主持人看到的版本生效。 */
export const retroChangeSchema = z.discriminatedUnion("op", [
  z.object({ op: z.literal("add"), kind, text, anonymous: z.boolean() }),
  z.object({
    op: z.literal("edit"),
    version,
    id: z.uuid(),
    kind,
    text,
    mergeId: z.uuid().nullable(),
    ownerId: z.string().nullable(),
    status: z.enum(["todo", "doing", "done"]),
  }),
  z.object({ op: z.literal("publish"), version }),
]);
/** 合并时保留正在编辑的条目，另一个条目由 mergeId 指定。 */
export type RetroChange = z.infer<typeof retroChangeSchema>;
/** 合并的条目保留提交数量，含匿名内容时整条匿名。 */
export type RetroEntry = {
  id: string;
  kind: keyof typeof retroKinds;
  text: string;
  author: string | null;
  count: number;
  owner: { id: string; name: string } | null;
  status: keyof typeof retroStates;
};
/** 正式回顾保留确认时的成员名称。 */
export type Retro = NewRetro & {
  id: string;
  hostId: string;
  hostName: string;
  entries: RetroEntry[];
  version: number;
  published: boolean;
};
