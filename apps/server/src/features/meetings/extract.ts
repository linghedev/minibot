/** 按小标题、清单和句子中的明确措辞分类。日期沿用会议里的说法，避免按导入日推算。 */
import { randomUUID } from "node:crypto";
import type { CreateMeeting, MeetingItem } from "@minibot/protocol/api";

const label =
  /^(讨论要点|要点|讨论|议题|已拍板的决定|已拍板|决定|决策|决议|结论|待办事项|待办|行动项|任务|todo|action items?|decisions?|discussion)(?:[：:]\s*|$)/i;
const deadline =
  /\d{4}[-/.年]\d{1,2}[-/.月]\d{1,2}日?|\d{1,2}月\d{1,2}[日号]?|(?:本|下|这)?周[一二三四五六日天末]|今天|明天|后天|月底|下周/;
const person =
  /负责人[：:]?\s*@?([\w.\-\p{Script=Han}]{1,24})|@([\w.\-\p{Script=Han}]{1,24}?)(?=负责|跟进|在|于|\s|[，,：:]|$)|(?:^由?|由|\s)([\w\p{Script=Han}]{1,12}?)\s*(?:负责|跟进|来做)/u;

// 只删能单独识别的字段，避免改负责人后事项仍显示旧人名。
function taskText(text: string, owner: string, due: string) {
  let result = text;
  if (owner) {
    result = result
      .replace("负责人：" + owner, "")
      .replace("负责人:" + owner, "")
      .replace("@" + owner, "")
      .replace("由" + owner + "负责", "")
      .replace(owner + "负责", "")
      .replace(owner + "跟进", "跟进")
      .replace(owner + "：我", "")
      .replace(owner + ":我", "");
  }
  if (due) {
    const index = result.indexOf(due);
    if (index >= 0) {
      const before = result.slice(0, index).replace(/(?:截止(?:日期)?[：:]?|最晚|在|于)\s*$/, "");
      const after = result.slice(index + due.length).replace(/^(?:之?前|内)/, "");
      result = before + after;
    }
  }
  return result.replace(/^[，,：:\s]+|[，,：:\s]+$/g, "") || text;
}

/** 只生成草稿，日期和人名不明确时由成员补充。 */
export function extractMeeting(input: CreateMeeting) {
  const items: MeetingItem[] = [];
  let title = input.title;
  let section: MeetingItem["kind"] | undefined;
  for (const raw of input.source.split(/\r\n?|\n/)) {
    const heading = /^#{1,6}\s+/.test(raw.trim());
    const check = /^\s*[-*+]\s+\[[ xX]\]/.test(raw);
    let line = raw
      .trim()
      .replace(/^(?:#{1,6}|>|[-*+]|\d+[.)、])\s*/, "")
      .replace(/^\[[ xX]\]\s*/, "")
      .replaceAll("**", "")
      .trim();
    if (!line) continue;
    const prefix = line.match(label);
    let explicit: MeetingItem["kind"] | undefined;
    if (prefix) {
      explicit = /待办|行动|任务|todo|action/i.test(prefix[1]!)
        ? "task"
        : /决定|决策|决议|结论|拍板|decision/i.test(prefix[1]!)
          ? "decision"
          : "point";
      line = line.slice(prefix[0].length).trim();
      if (!line) {
        section = explicit;
        continue;
      }
    } else if (heading) {
      section = undefined;
      if (!items.length) {
        title ||= line.slice(0, 80);
        continue;
      }
    }
    for (const fragment of line.split(/[。；;]+/)) {
      const text = fragment.trim();
      if (!text) continue;
      const speaker = text.match(/^([\w\p{Script=Han}]{1,12})[：:]\s*我/u)?.[1];
      const owner = speaker ?? text.match(person)?.slice(1).find(Boolean) ?? "";
      const due = text.match(deadline)?.[0] ?? "";
      const kind: MeetingItem["kind"] = /未决定|待定|尚未|未拍板|[？?]$/.test(text)
        ? "point"
        : check || /待办|负责(?!人)|跟进|^todo\b/i.test(text) || (owner && due)
          ? "task"
          : (explicit ??
            (/决定|决议|拍板|一致同意|敲定|最终确定/.test(text)
              ? "decision"
              : (section ?? "point")));
      items.push({
        id: randomUUID(),
        text: kind === "task" ? taskText(text, owner, due) : text,
        kind,
        owner: kind === "task" ? owner : "",
        due: kind === "task" ? due : "",
        confirmed: false,
        done: false,
      });
    }
  }
  return { items, title: title || items[0]?.text.slice(0, 48) || "会议记录" };
}
