/** 团队议程的表单和增量操作。时间用毫秒，参与人保留开会前登记的名字。 */
import { z } from "zod";

const titleSchema = z.string().trim().min(1, "请填写主题").max(150, "主题最多 150 字");
/** 参与人从团队成员中选择。 */
export const createAgendaSchema = z.strictObject({
  title: titleSchema,
  startsAt: z.number().int().positive("请选择会议时间").max(253402300799999),
  memberIds: z.array(z.string().min(1)).min(1, "请至少选择一位参与人"),
});
/** 新建议程的表单数据。 */
export type CreateAgenda = z.infer<typeof createAgendaSchema>;
const itemId = z.string().min(1);
/** 只提交本次操作，避免覆盖其他成员刚添加的内容。 */
export const agendaChangeSchema = z.discriminatedUnion("action", [
  z.strictObject({
    action: z.literal("add"),
    title: titleSchema,
    description: z.string().trim().max(4000, "说明最多 4000 字"),
    minutes: z
      .number()
      .int("预计时长请填整数")
      .min(1, "预计时长至少 1 分钟")
      .max(1440, "预计时长最多 1440 分钟"),
  }),
  z.strictObject({ action: z.literal("move"), itemId, direction: z.enum(["up", "down"]) }),
  z.strictObject({
    action: z.literal("status"),
    itemId,
    status: z.enum(["pending", "discussed", "skipped"]),
  }),
  z.strictObject({ action: z.literal("close"), closed: z.boolean() }),
]);
/** 可单独提交的议程操作。 */
export type AgendaChange = z.infer<typeof agendaChangeSchema>;
/** 数组顺序即讨论顺序。 */
export type AgendaItem = Omit<Extract<AgendaChange, { action: "add" }>, "action"> & {
  id: string;
  status: Extract<AgendaChange, { action: "status" }>["status"];
};
/** 已结束的会议可重新打开。 */
export type Agenda = {
  id: string;
  title: string;
  startsAt: number;
  participants: { id: string; name: string }[];
  items: AgendaItem[];
  closed: boolean;
};

/** 按最新顺序应用单个操作。目标已不存在时返回 undefined，移到边界时保持原顺序。 */
export function changeAgenda(
  agenda: Agenda,
  change: AgendaChange,
  newId: () => string,
): Agenda | undefined {
  if (change.action === "close") return { ...agenda, closed: change.closed };
  const items = [...agenda.items];
  if (change.action === "add") {
    const { title, description, minutes } = change;
    items.push({ id: newId(), title, description, minutes, status: "pending" });
  } else {
    const index = items.findIndex((item) => item.id === change.itemId);
    const item = items[index];
    if (!item) return undefined;
    if (change.action === "status") items[index] = { ...item, status: change.status };
    else {
      const next = index + (change.direction === "up" ? -1 : 1);
      if (items[next]) {
        items[index] = items[next];
        items[next] = item;
      }
    }
  }
  return { ...agenda, items };
}
