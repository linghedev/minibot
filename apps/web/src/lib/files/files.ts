/**
 * 成果和附件（D2、D7）的下载和预览地址（按 `@minibot/protocol/api` 的 `RawApi` 拼），以及文件列表要用的几个纯函数：
 * 大小的写法、把文件名拆成「主体 + 扩展名」（超长时在中间省略、保留扩展名）、按「今天 / 本周 / 更早」分组。
 * 不发请求：取预览的文字内容在 `queries.ts`。
 */
import type { FileRef, RawApi } from "@minibot/protocol/api";

type FileQuery = RawApi["GET /api/files/:id"]["query"];

/**
 * 一个文件的地址。
 * @param inline 为真时是预览（浏览器里直接打开），否则是下载
 */
export function fileUrl(id: string, inline = false): string {
  const query: FileQuery = inline ? { inline: "1" } : {};
  const search = new URLSearchParams(query).toString();
  return `/api/files/${encodeURIComponent(id)}${search ? `?${search}` : ""}`;
}

/**
 * 预览 HTML 的 iframe 的 `sandbox`：允许脚本和表单，页面能交互；允许链接在新标签页打开，打开的网站不受沙箱限制。
 * 不给 `allow-same-origin`：页面和本站不同源，脚本读不到本站的页面和 cookie，发给本站接口的请求也不带登录的 cookie（它是 `SameSite=Lax`）。
 * 也不给 `allow-top-navigation`（把整个页面跳走）、`allow-modals`（alert 这类挡住整个页面的对话框）和 `allow-downloads`。
 */
export const HTML_PREVIEW_SANDBOX =
  "allow-scripts allow-forms allow-popups allow-popups-to-escape-sandbox";

/** 点一个文件后做什么：`preview` 打开占满聊天框的预览，`pdf` 在浏览器里用默认方式打开，`download` 下载后交给系统默认应用。 */
export type FileAction = "preview" | "pdf" | "download";

/**
 * 按 `FileRef.preview` 决定点文件后的动作。server 没给 `preview` 的（Word、压缩包、超过 1 MB 的文字等）只能下载。
 * @param file 只用到 `preview`
 */
export function fileAction(file: Pick<FileRef, "preview">): FileAction {
  if (file.preview === "pdf") return "pdf";
  if (file.preview !== undefined) return "preview";
  return "download";
}

/** 文件大小：「512 B」「48 KB」「3.2 MB」「1.2 GB」。不足 10 的保留一位小数。 */
export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ["KB", "MB", "GB", "TB"];
  let value = bytes / 1024;
  let unit = 0;
  while (value >= 1024 && unit < units.length - 1) {
    value /= 1024;
    unit += 1;
  }
  return `${value < 10 ? value.toFixed(1) : Math.round(value)} ${units[unit]}`;
}

/**
 * 把文件名拆成主体和扩展名，界面上只省略主体，扩展名总是看得见。没有扩展名、或者只有扩展名（`.env`）时 `ext` 是空的。
 * 扩展名超过 10 个字符的不当扩展名。
 */
export function splitName(name: string): { base: string; ext: string } {
  const dot = name.lastIndexOf(".");
  if (dot <= 0 || name.length - dot > 11) return { base: name, ext: "" };
  return { base: name.slice(0, dot), ext: name.slice(dot) };
}

/** 成果列表的分组（PRD F-4）。 */
export type DayGroup = "today" | "week" | "earlier";

/** 分组的标题。 */
export const DAY_GROUP_TITLES: Record<DayGroup, string> = {
  today: "今天",
  week: "本周",
  earlier: "更早",
};

const WEEKDAYS = ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];

// 某个时刻在这个时区里是哪一天（`2026-12-18`）和星期几（周一是 0）。
function dayIn(at: number, timezone: string): { day: string; weekday: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: timezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  }).formatToParts(at);
  const get = (type: string) => parts.find((p) => p.type === type)?.value ?? "";
  return {
    day: `${get("year")}-${get("month")}-${get("day")}`,
    weekday: WEEKDAYS.indexOf(get("weekday")),
  };
}

/**
 * 按「今天 / 本周 / 更早」分组：按 `timezone`（团队默认时区）算日子；本周从周一算起，不含今天。
 * 每组里保持传进来的顺序；空的组不出现。
 * @returns 按「今天、本周、更早」的顺序
 */
export function groupByDay<T>(
  items: readonly T[],
  at: (item: T) => number,
  now: number,
  timezone: string,
): { group: DayGroup; items: T[] }[] {
  const today = dayIn(now, timezone);
  // 本周一是哪一天：日期按 UTC 的日子做减法，不受夏令时影响。
  const monday = new Date(`${today.day}T00:00:00Z`);
  monday.setUTCDate(monday.getUTCDate() - Math.max(today.weekday, 0));
  const mondayDay = monday.toISOString().slice(0, 10);
  const groups: Record<DayGroup, T[]> = { today: [], week: [], earlier: [] };
  for (const item of items) {
    const { day } = dayIn(at(item), timezone);
    const group =
      day === today.day ? "today" : day >= mondayDay && day < today.day ? "week" : "earlier";
    groups[group].push(item);
  }
  return (["today", "week", "earlier"] as const)
    .filter((group) => groups[group].length > 0)
    .map((group) => ({ group, items: groups[group] }));
}
