/** 事故登记和处理记录。时间线按写入顺序排列，署名保留操作时的名称。 */
import { z } from "zod";
import { textField } from "./fields.ts";

/** 发生时间用毫秒时间戳，允许事后补录。 */
export const createIncidentSchema = z.object({
  title: textField("标题", { max: 160 }),
  occurredAt: z
    .number({ error: "请填写发生时间" })
    .int()
    .min(0, "发生时间不能早于 1970 年")
    .refine((t) => t <= Date.now(), "发生时间不能晚于现在"),
  impact: textField("影响范围", { max: 2000 }),
  ownerId: textField("负责人", { max: 100 }),
  description: textField("经过", { max: 10000 }),
});
/** 新建时用成员编号指定负责人。 */
export type CreateIncident = z.infer<typeof createIncidentSchema>;
/** 处理记录只追加，恢复和复盘各记一次。 */
export const incidentActionSchema = z.discriminatedUnion("kind", [
  z.object({ kind: z.literal("note"), text: textField("处理记录", { max: 5000 }) }),
  z.object({ kind: z.literal("recover") }),
  z.object({
    kind: z.literal("review"),
    cause: textField("原因", { max: 10000 }),
    improvement: textField("后续改进", { max: 10000 }),
  }),
]);
/** 时间和署名由服务端补齐。 */
export type IncidentAction = z.infer<typeof incidentActionSchema>;
/** 每条记录有独立编号，同一毫秒可以有多次操作。 */
export type IncidentEntry = IncidentAction & { id: string; at: number; author: string };
/** 负责人离开团队后仍显示原来的姓名。 */
export type Incident = CreateIncident & {
  id: string;
  owner: string;
  status: "active" | "recovered" | "reviewed";
  timeline: IncidentEntry[];
};

/** 状态只由时间线决定，恢复后的补充说明不会改变状态。 */
export function incidentStatus(entries: IncidentEntry[]): Incident["status"] {
  const last = entries.findLast((entry) => entry.kind !== "note");
  return last?.kind === "review" ? "reviewed" : last?.kind === "recover" ? "recovered" : "active";
}
