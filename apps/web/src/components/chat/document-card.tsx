/**
 * 同一文档可在对话里留下多次报告。普通卡片指向在线版，带序号的卡片固定到交付时的内容。
 */
import type { Part } from "@minibot/protocol/api";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { docEntry } from "#lib/docs/history.ts";
import { usePaths } from "#lib/paths.ts";

/** 标题和摘要取自交付当时，点开在线版后才显示最新内容。 */
export function DocumentCard({ part }: { part: Extract<Part, { kind: "doc" }> }) {
  const paths = usePaths();
  return (
    <Link
      className="flex w-full max-w-md items-start gap-3 rounded-lg border border-border bg-card p-4 hover:bg-accent"
      to={paths.doc(part.docId, part.seq)}
      state={docEntry}
    >
      <span className="flex size-9 shrink-0 items-center justify-center rounded-md bg-brand-container text-brand">
        <Icon name="file" />
      </span>
      <span className="flex min-w-0 flex-col gap-1">
        <span className="truncate text-label-lg font-medium">{part.title}</span>
        {part.summary && (
          <span className="line-clamp-2 text-body-sm text-muted-foreground">{part.summary}</span>
        )}
        <span className="text-label-sm text-brand">
          {part.seq ? "查看留档版本" : "打开文档 · 共创画布"}
        </span>
      </span>
    </Link>
  );
}
