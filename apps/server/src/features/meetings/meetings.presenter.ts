/** 团队列表只显示确认结果。详情供成员回看和审核。 */
import type { Meeting, MeetingSummary } from "@minibot/protocol/api";
import type { MeetingRow } from "./meetings.repository.ts";

/** 列表隐藏所有未确认的内容。 */
export function summarizeMeeting({
  id,
  title,
  items,
  createdAt,
}: Pick<MeetingRow, "id" | "title" | "items" | "createdAt">): MeetingSummary {
  return {
    id,
    title,
    createdAt: createdAt.getTime(),
    pending: items.filter((i) => !i.confirmed).length,
    records: items.filter((i) => i.confirmed && i.kind !== "point"),
  };
}
/** 详情保留原始文字和条目顺序。 */
export function presentMeeting(row: MeetingRow): Meeting {
  return { ...row, createdAt: row.createdAt.getTime() };
}
