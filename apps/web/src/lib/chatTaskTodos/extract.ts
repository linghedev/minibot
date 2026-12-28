/** 从成员选中的消息逐条生成可编辑草稿。相对日期从发言当天算，日期按浏览器本地日历显示。 */
import {
  messageText,
  type Member,
  type Message,
  type ChatTaskTodoDraft,
} from "@minibot/protocol/api";

/** 日期控件和截止日期筛选共用本地年月日。 */
export function localDay(date: Date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}

function deadline(text: string, createdAt: number) {
  const date = new Date(createdAt);
  const explicit = /(?:(\d{4})[-年/])?(\d{1,2})[-月/](\d{1,2})日?/.exec(text);
  if (explicit) {
    const month = Number(explicit[2]) - 1,
      day = Number(explicit[3]);
    date.setFullYear(Number(explicit[1] ?? date.getFullYear()), month, day);
    if (date.getMonth() !== month || date.getDate() !== day) return;
    return { token: explicit[0], due: localDay(date) };
  }
  const relative = /今天|今晚|明天|后天|([下本这]?)(?:周|星期)([一二三四五六日天])/.exec(text);
  if (!relative) return;
  const weekday = (date.getDay() + 6) % 7;
  let days = relative[0] === "明天" ? 1 : relative[0] === "后天" ? 2 : 0;
  if (relative[2]) {
    days = "一二三四五六日".indexOf(relative[2].replace("天", "日")) - weekday;
    if (relative[1] === "下" || (!relative[1] && days < 0)) days += 7;
  }
  date.setDate(date.getDate() + days);
  return { token: relative[0], due: localDay(date) };
}

/** 按列表项和句子拆分。只匹配团队里已有的成员，第一人称承诺归发言成员。 */
export function extractChatTaskTodos(
  message: Message,
  members: readonly Member[],
): ChatTaskTodoDraft[] {
  const names = members.toSorted((a, b) => b.name.length - a.name.length);
  return messageText(message)
    .split(/[\n；;。]+|[，,](?=\s*@)/)
    .map((s) => s.trim().replace(/^(?:[-*•]|\d+[.、)）])\s*(?:\[ \]\s*)?/, ""))
    .filter(Boolean)
    .map((line) => {
      const owner = names.find(
        (m) =>
          line.includes("@" + m.name) ||
          line.startsWith(m.name) ||
          line.includes("由" + m.name) ||
          line.includes("负责人：" + m.name),
      );
      const due = deadline(line, message.createdAt);
      let title = line;
      if (owner) {
        const marker = ["@", "由", "负责人：", ""]
          .map((prefix) => prefix + owner.name)
          .find((token) => line.includes(token));
        if (marker) title = title.replace(marker, "");
      }
      if (due) {
        const start = title.indexOf(due.token);
        if (start >= 0)
          title =
            title.slice(0, start) +
            title.slice(start + due.token.length).replace(/^\s*(?:之前|前(?!端|往|台))/, "");
      }
      title = title
        .replace(/^(?:[，,：:\s]|请|我来|我负责|负责|截止到?)+/, "")
        .replace(/[，,：:\s]+$/, "");
      return {
        messageId: message.id,
        title: title || line,
        ownerId:
          owner?.id ??
          (message.author.kind === "member" && /^我(?:来|负责|会)/.test(line)
            ? message.author.id
            : null),
        due: due?.due ?? null,
      };
    });
}
