/** 成员状态按本地时区显示。页面停留期间只在最近一次恢复时更新。 */
import type { Member } from "@minibot/protocol/api";
import { useEffect, useState } from "react";

/** 没有状态的成员默认可联系。 */
export const availabilityLabels = { available: "可联系", busy: "忙碌", leave: "请假" };

/** 给成员列表、提及选单和发送提示共用。 */
export function availabilityText({ availability }: Member) {
  if (!availability) return availabilityLabels.available;
  const { status, note, until } = availability;
  return [
    availabilityLabels[status],
    note,
    until &&
      "预计 " +
        new Date(until).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" }) +
        " 恢复",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** 只在最近的恢复时间更新。超出浏览器定时器上限时分段等待。 */
export function useCurrentMembers(members: readonly Member[]) {
  const [now, setNow] = useState(Date.now);
  const next = Math.min(
    ...members
      .map((m) => m.availability?.until)
      .filter((t): t is number => t !== undefined && t > now),
  );
  useEffect(() => {
    if (!Number.isFinite(next)) return;
    const timer = setTimeout(
      () => setNow(Math.max(now, Date.now())),
      Math.min(next - Date.now(), 2147483647),
    );
    return () => clearTimeout(timer);
  }, [next, now]);
  return members.map<Member>((m) =>
    m.availability?.until && m.availability.until <= now
      ? { id: m.id, name: m.name, email: m.email }
      : m,
  );
}
