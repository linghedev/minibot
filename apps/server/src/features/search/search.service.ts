/** 汇总团队可见的搜索结果。文件内容逐个读取，避免同时在内存里保留所有成果。 */
import type {
  GlobalSearchQuery,
  SearchHit,
  SearchResults,
  SearchSource,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { fileRef } from "#features/files/files.presenter.ts";
import type { FilesService } from "#features/files/files.service.ts";
import { MESSAGE_PAGE_SIZE, searchRows, searchTextRows } from "./search.repository.ts";

function fragments(q: string) {
  const chars = Array.from(q);
  const half = Math.max(1, Math.floor(chars.length / 2));
  return [
    ...new Set([
      chars.slice(0, -1).join(""),
      chars.slice(1).join(""),
      chars.slice(0, half).join(""),
      chars.slice(-half).join(""),
      ...q.split(/\s+/u).slice(0, 5),
    ]),
  ]
    .map((s) => s.trim())
    .filter((s) => s && s !== q);
}

/** 首轮只查完整关键词。没有命中时用首尾片段再查，建议中只保留有原文的片段。 */
export async function searchTeam(
  db: Db,
  storage: FilesService,
  { q, before }: GlobalSearchQuery,
  signal: AbortSignal,
): Promise<SearchResults> {
  const items: SearchHit[] = [];
  const suggestions = new Set<string>();
  const parts = fragments(q);
  const term = q.toLowerCase();
  const letters = Array.from(term);
  function suggest(text: string) {
    if (items.length || !parts.length) return;
    for (const part of parts) {
      const token = part.toLowerCase();
      const index = text.indexOf(token);
      if (index < 0) continue;
      suggestions.add(part);
      // 错字可能出现在词首或词尾，从命中片段向另一侧补齐，再核对差异。
      const start = term.startsWith(token) ? index : index + token.length - term.length;
      if (start < 0) continue;
      const word = text.slice(start, start + term.length);
      if (
        word.length === term.length &&
        /^[\p{L}\p{N}_-]+$/u.test(word) &&
        Array.from(word).filter((c, i) => c !== letters[i]).length === 1
      )
        suggestions.add(word);
    }
  }
  function add(source: SearchSource, ...texts: string[]) {
    const values = [...texts, source.title];
    for (const value of values) {
      const lower = value.toLowerCase();
      const at = lower.indexOf(term);
      if (at < 0) {
        suggest(lower);
        continue;
      }
      const start = Math.max(0, at - 24),
        end = at + q.length + 64;
      items.push({
        ...source,
        snippet: (start ? "…" : "") + value.slice(start, end) + (end < value.length ? "…" : ""),
      });
      return;
    }
  }
  const { chat, docs, installed, artifacts, people, agents } = await searchRows(db, q, before);
  const next = chat.length > MESSAGE_PAGE_SIZE ? chat[MESSAGE_PAGE_SIZE - 1]?.id : undefined;
  const names = new Map([...people, ...agents].map((p) => [p.id, p.name]));
  for (const row of chat.slice(0, MESSAGE_PAGE_SIZE)) {
    const title = row.name ?? names.get(row.bot!) ?? "Bot";
    add(
      {
        id: row.id,
        title,
        kind: row.bot ? "direct" : "group",
        target: row.bot ?? row.channel,
        context: title,
        author: row.routine ?? names.get(row.author) ?? "已删除",
        authorKey: row.kind + "-" + row.author,
        at: row.at.getTime(),
      },
      row.text,
    );
  }
  for (const row of docs) {
    add(
      {
        kind: "doc",
        id: row.id,
        title: row.title,
        context: "团队资料库",
        author: row.name,
        authorKey: row.author.startsWith("member-") ? row.author : "bot-" + row.author,
        at: row.at.getTime(),
      },
      row.text ?? "",
      row.summary ?? "",
    );
  }
  for (const row of installed) {
    const author = row.updatedBy ?? row.ownerBotId;
    add(
      {
        kind: "skill",
        id: row.id,
        title: row.name,
        context: row.ownerBotId ? (names.get(row.ownerBotId) ?? "Bot") : "团队共享",
        author: author ? (names.get(author) ?? "已删除") : "团队",
        authorKey: author ? "bot-" + author : "team",
        at: row.updatedAt.getTime(),
      },
      row.description,
    );
  }
  for (const { item, file, group } of artifacts) {
    // 浏览器更换关键词时会中止上一次请求，剩余文件无需打开。
    if (signal.aborted) return { items: [], suggestions: [] };
    add(
      {
        kind: "file",
        id: item.id,
        file: fileRef(file),
        title: file.name,
        context: group ?? item.botName,
        author: item.botName,
        authorKey: "bot-" + item.botId,
        at: item.createdAt.getTime(),
      },
      file.name.toLowerCase().includes(term) ? "" : await storage.previewText(file),
    );
  }
  if (items.length || before || next)
    return {
      items: items.toSorted((a, b) => b.at - a.at),
      suggestions: [],
      ...(next && { before: next }),
    };
  if (parts.length && suggestions.size < 3) {
    const [messages, nodes] = await searchTextRows(db, parts, true);
    for (const row of [...messages, ...nodes]) if (row.text) suggest(row.text.toLowerCase());
  }
  return {
    items,
    suggestions: [...suggestions].toSorted((a, b) => b.length - a.length).slice(0, 3),
  };
}
