/** 从可核对的原句和交付记录生成草稿，无需接入模型。 */
import type { WeeklyDraft, WeeklyReport, WeeklySummary } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import * as repo from "./weekly.repository.ts";
import { presentWeekly } from "./weekly.presenter.ts";

type Item = WeeklyDraft["items"][number];

function summarize(data: Awaited<ReturnType<typeof repo.sources>>) {
  const items: Item[] = [];
  const seen = new Set<string>();
  function add(section: Item["section"], text: string, source: Item["source"]) {
    const line =
      text.length > 300 ? text.slice(0, 299).replace(/[\uD800-\uDBFF]$/, "") + "…" : text;
    const key =
      section +
      line +
      (source?.kind === "doc" || source?.kind === "file" ? JSON.stringify(source) : "");
    if (seen.has(key)) return;
    seen.add(key);
    items.push({ section, text: line, source });
  }
  function extract(body: string, source: Item["source"]) {
    for (const raw of body.split(/[。！；\n]+|(?<=[?？])/u)) {
      const line = raw.trim().replace(/^[-*•]\s+/, "");
      if (!line || /[?？]$|是否|能否|可以吗|了吗|请问/.test(line)) continue;
      if (
        /决定|决策|敲定|达成一致|确定采用|定为|拍板|\bdecided\b/i.test(line) &&
        !/未决定|待决定|尚未确定|没有决定|还没决定|待决策/.test(line)
      )
        add("本周决策", line, source);
      else if (/下周|下星期|下一步|后续跟进|next week/i.test(line)) add("下周跟进", line, source);
      else if (
        /待办|待定|待决策|未决定|待决定|未完成|没完成|尚未|还没|进行中|正在|处理中|等待|阻塞|卡在|逾期|延期|待确认|待跟进|\[ \]|\b(todo|blocked|overdue|in progress)\b/i.test(
          line,
        )
      ) {
        add("进行中与逾期", line, source);
        add("下周跟进", "核对进度：" + line, source);
      } else if (
        /已完成|已经完成|完成了|已上线|已合并|已修复|已交付|已发布|已解决|已通过|^完成[：: ]|\[x\]|\b(completed|shipped|merged|released)\b/i.test(
          line,
        )
      )
        add("本周完成", line, source);
    }
  }
  for (const file of data.artifacts)
    add("本周完成", "交付 " + file.name + (file.note ? " · " + file.note : ""), {
      kind: "file",
      id: file.id,
    });
  for (const pub of data.publications) {
    const source = { kind: "doc", id: pub.id, seq: pub.seq } as const;
    add("本周完成", "发布《" + pub.title + "》" + (pub.summary ? " · " + pub.summary : ""), source);
    extract(pub.summary, source);
  }
  const published = new Set(data.publications.map((p) => p.id));
  for (const doc of data.docs) {
    if (published.has(doc.id)) continue;
    const source = { kind: "doc", id: doc.id } as const;
    add("本周完成", "交付文档《" + doc.title + "》", source);
    if (doc.current && doc.summary) extract(doc.summary, source);
  }
  for (const msg of data.conversation) {
    const source: Item["source"] = msg.bot
      ? { kind: "bot", id: msg.bot, message: msg.id }
      : { kind: "chat", id: msg.channel, message: msg.id };
    for (const part of msg.parts) if (part.kind === "text") extract(part.text, source);
  }
  return items;
}

/** 只保存成员提交的内容，不在确认时重新生成。 */
export function createWeeklyService(db: Db) {
  return {
    async draft(start: string): Promise<WeeklyDraft> {
      return { start, items: summarize(await repo.sources(db, start)) };
    },
    async history(): Promise<WeeklySummary[]> {
      return (await repo.history(db)).map(presentWeekly);
    },
    async get(id: string): Promise<WeeklyReport> {
      const row = await repo.find(db, id);
      if (!row) throw new AppError("not-found", "没有这份周报");
      return presentWeekly(row);
    },
    async save(draft: WeeklyDraft, author: string): Promise<WeeklyReport> {
      return presentWeekly(await repo.save(db, draft, author));
    },
  };
}
/** 供成员接口调用。 */
export type WeeklyService = ReturnType<typeof createWeeklyService>;
