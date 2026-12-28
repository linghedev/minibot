/** 值班按团队时区的自然日安排。日期字符串按字典序比较，单日班次的起止日相同。 */
import { z } from "zod";
import { textField } from "./fields.ts";

const day = z.iso.date({ error: "请选择有效日期" });
const memberId = textField("值班人", { max: 100 });
const id = z.uuid({ error: "班次编号无效" });

/** 改派和取消保留原值班人编号，避免覆盖别人刚做的改派。 */
export const oncallChangeSchema = z.discriminatedUnion("kind", [
  z
    .object({ kind: z.literal("schedule"), memberId, start: day, end: day })
    .refine((v) => v.start <= v.end, "结束日期不能早于开始日期"),
  z.object({ kind: z.literal("assign"), id, from: memberId, memberId }),
  z.object({ kind: z.literal("cancel"), id, from: memberId }),
  z.object({ kind: z.literal("note"), id, note: textField("交接备注", { min: 0, max: 2000 }) }),
]);
/** 交接备注传空字符串表示清除。 */
export type OncallChange = z.infer<typeof oncallChangeSchema>;
/** 日期范围包含结束日。 */
export type OncallShift = {
  id: string;
  memberId: string;
  start: string;
  end: string;
  note: string;
};
/** 班次按开始日期升序排列，今天以服务端的团队时区为准。 */
export type OncallRoster = { today: string; timezone: string; shifts: OncallShift[] };
