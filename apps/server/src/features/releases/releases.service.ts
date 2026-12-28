/** 从团队可读的正文提取候选句，不把工具调用和思考过程写进草稿。正式版本只追加。 */
import { randomUUID } from "node:crypto";
import type {
  PublishRelease,
  ReleaseDraft,
  ReleaseScope,
  ReleaseSource,
} from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import * as repo from "./releases.repository.ts";
import { presentRelease } from "./releases.presenter.ts";

function conversation(row: {
  id: string;
  name: string | null;
  botId: string | null;
  botName: string | null;
}): ReleaseSource {
  return {
    kind: "对话",
    id: row.id,
    label: row.name ?? row.botName ?? "对话",
    botId: row.botId ?? undefined,
  };
}
function classify(text: string) {
  if (/已知问题|尚未|仍然|暂不|待修复|未解决|仍有|known issue|unresolved/i.test(text))
    return "已知问题";
  if (/修复|修正|解决了|纠正|\bfix(?:ed|es)?\b/i.test(text)) return "修复";
  if (/新增|上线|增加|加入|现已支持|支持了|添加|^支持|\b(?:feat|added|new)\b/i.test(text))
    return "新增";
  if (/优化|改进|更新|调整|提升|加快|减少|改为|\b(?:improved|changed|updated|perf)\b/i.test(text))
    return "改进";
  return undefined;
}

/** 同一句在多处出现时只保留首个来源。 */
export function createReleaseService(db: Db) {
  return {
    async sources(): Promise<ReleaseSource[]> {
      const { chats, docs, artifacts } = await repo.catalog(db);
      return [
        ...chats.map(conversation),
        ...docs.map(({ id, manifest }) => ({ kind: "文档" as const, id, label: manifest.title })),
        ...artifacts.map(({ id, name }) => ({ kind: "成果" as const, id, label: name })),
      ];
    },
    async draft(scope: ReleaseScope): Promise<ReleaseDraft> {
      const { chats, docs, artifacts } = await repo.material(db, scope);
      const items: ReleaseDraft["items"] = [];
      let truncated = chats.length > 1000;
      const seen = new Set<string>();
      function extract(body: string, source: ReleaseSource, fallback = false) {
        let heading: ReleaseDraft["items"][number]["section"] | undefined;
        let found = false;
        for (const raw of body.split(/[\n。；]|(?<=\.)\s+/)) {
          const text = raw.replace(/^[\s#*>•-]+|[\s*]+$/g, "").trim();
          if (!text) continue;
          if (/^(新增|修复|已知问题|改进)[：:]?$/.test(text)) {
            heading = classify(text);
            continue;
          }
          if (raw.startsWith("#")) heading = undefined;
          const section = classify(text) ?? heading;
          if (!section || /^(请|计划|希望|准备|建议|能否)|[?？]$/.test(text)) continue;
          found = true;
          if (seen.has(text)) continue;
          if (items.length >= 100) {
            truncated = true;
            break;
          }
          seen.add(text);
          items.push({ id: randomUUID(), section, text: text.slice(0, 1500), source });
          if (text.length > 1500) truncated = true;
        }
        if (fallback && !found) extract("新增成果「" + source.label + "」", source);
      }
      for (const row of artifacts)
        extract(row.note ?? "", { kind: "成果", id: row.id, label: row.name }, true);
      for (const row of docs)
        extract([row.manifest.title, row.manifest.summary, row.node?.props.text].join("\n"), {
          kind: "文档",
          id: row.id,
          label: row.manifest.title,
        });
      for (const row of chats.slice(0, 1000))
        for (const part of row.parts)
          if (part.kind === "text")
            extract(part.text, { ...conversation(row), messageId: row.messageId });
      return { items, truncated };
    },
    async history() {
      return (await repo.history(db)).map(presentRelease);
    },
    async publish({ base, title, items }: PublishRelease, author: string) {
      const conflict = new AppError("conflict", "发布说明已更新，请重新打开最新版再编辑");
      if (base && (await repo.latest(db, base.id)) !== base.version) throw conflict;
      const row = await repo.append(db, {
        id: base?.id ?? randomUUID(),
        version: (base?.version ?? 0) + 1,
        title,
        items,
        author,
      });
      if (!row) throw conflict;
      return presentRelease(row);
    },
  };
}
