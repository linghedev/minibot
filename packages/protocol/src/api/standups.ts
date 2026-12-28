/** 每日站会。日期由服务端按团队时区确定，写入时带回页面上的日期，防止跨日误交。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const day = z.iso
  .date({ error: "日期要写成有效的年-月-日" })
  .refine((value) => value >= "0001-01-01", "年份不能为零");

/** 不传日期时读今天。 */
export const standupQuerySchema = z.object({ day: day.optional() });
/** 站会日期查询参数。 */
export type StandupQuery = z.infer<typeof standupQuerySchema>;

/** 没有阻塞时可以留空。 */
export const standupBodySchema = z.object({
  day,
  yesterday: textField("昨天完成的工作", { max: 2000 }),
  today: textField("今天的计划", { max: 2000 }),
  blockers: textField("阻塞", { max: 2000, min: 0 }),
});
/** 同一天重复提交会替换自己的三栏。 */
export type StandupBody = z.infer<typeof standupBodySchema>;
/** 署名取自提交时的登录账号。 */
export type StandupEntry = Omit<StandupBody, "day"> & { memberId: string; name: string };
/** currentDay 是团队今天的日期，day 是正在查看的日期。 */
export type StandupDay = {
  day: string;
  currentDay: string;
  timezone: string;
  entries: StandupEntry[];
};
