/** 团队工时表单与接口共用校验，成员信息由登录会话提供。 */
import { z } from "zod";
/** 一条记录只属于一个自然日，时长精确到分钟。 */
export const timeLogBodySchema = z.object({
  date: z.iso.date("请选择有效日期").refine((value) => !value.startsWith("0000"), "请选择有效日期"),
  item: z.string("请填写事项").trim().min(1, "请填写事项").max(120, "事项最多 120 个字"),
  minutes: z.int("请填写整数分钟").min(1, "时长至少 1 分钟").max(1440, "单条工时不能超过 24 小时"),
  note: z.string("请填写文字说明").trim().max(2000, "说明最多 2000 个字").default(""),
});
/** 新建和整条修改共用的字段。 */
export type TimeLogBody = z.infer<typeof timeLogBodySchema>;
/** 团队列表中的记录，保留填报时的姓名。 */
export type TimeLog = TimeLogBody & { id: string; memberId: string; memberName: string };
