/**
 * 团队资料库和 Bot 详情面板共用筛选、空状态和列表。在线文档也可由成员导入。
 * 页面按筛选条件取数据，资料库负责输入状态，翻页和加载失败时输入框留在原位。
 */
import { Link } from "react-router";
import { useSearchParams } from "react-router";
import type { Bot, Chat, Deliverable, DeliverablesQuery, DocSummary } from "@minibot/protocol/api";
import { type ReactNode, useEffect, useState } from "react";
import { StartActions } from "#components/chat/start-actions.tsx";
import { DeliverableRow, deliverableWhere } from "#components/files/deliverable-list.tsx";
import { EmptyState, Page, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { Card } from "#components/ui/card.tsx";
import { DAY_GROUP_TITLES, groupByDay } from "#lib/files/files.ts";
import { DocRow, ImportDoc, type ManageDoc, type LoadAccess } from "#views/docs/library.tsx";
import { libraryEntries } from "./library.logic.ts";
import { usePaths } from "#lib/paths.ts";

/** 搜索和类型可叠加。省略的字段不限制结果，翻页沿用同一组条件。 */
export type LibraryFilter = {
  kind?: DeliverablesQuery["kind"] | "doc" | "trash";
  q?: string | undefined;
};

const kinds = [
  { value: undefined, label: "全部" },
  { value: "doc", label: "文档" },
  { value: "file", label: "文件" },
  { value: "image", label: "图片" },
  { value: "trash", label: "文档回收站" },
] as const;

/** 指定 Bot 时嵌在详情面板里，否则作为独立的团队资料库页面。 */
export function LibraryView({
  bot,
  tags,
  children,
  onImport,
}: {
  bot?: Bot | undefined;
  onImport?: (file: File) => Promise<void>;
  tags?: ReactNode;
  children: (filter: LibraryFilter) => ReactNode;
}) {
  const paths = usePaths();
  const [params, setParams] = useSearchParams();
  const tagging = !!tags && params.has("tags");
  const [kind, setKind] = useState<LibraryFilter["kind"]>();
  const [input, setInput] = useState("");
  const [search, setSearch] = useState("");
  const text = input.trim();
  useEffect(() => {
    // 连续输入只查停下来后的关键词，清空时立即回到未搜索的列表。
    if (!text) return;
    const timer = setTimeout(() => setSearch(text), 200);
    return () => clearTimeout(timer);
  }, [text]);
  const placeholder =
    kind === "trash"
      ? "搜索已删除的文档"
      : bot
        ? "搜索标题、文件名或说明"
        : "搜索标题、文件名、说明或 Bot";
  const content = (
    <div className="@container flex min-w-0 flex-col gap-5">
      <div className="flex flex-col gap-3 @xl:flex-row @xl:items-center @xl:justify-between">
        <div
          role="group"
          aria-label="资料类型"
          className="flex w-fit max-w-full flex-wrap gap-0.5 rounded-lg bg-muted p-0.75 @md:rounded-full"
        >
          {kinds
            .filter((item) => !bot || item.value !== "trash")
            .map(({ label, value }) => (
              <button
                key={label}
                type="button"
                aria-pressed={!tagging && kind === value}
                className="h-7 cursor-pointer rounded-full px-2 @sm:px-3 text-label-md font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border max-md:h-10"
                onClick={() => {
                  if (tagging) setParams({});
                  setKind(value);
                }}
              >
                {label}
              </button>
            ))}
          {tags && (
            <button
              type="button"
              aria-pressed={tagging}
              className="h-7 cursor-pointer rounded-full px-2 @sm:px-3 text-label-md font-medium text-muted-foreground hover:text-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border max-md:h-10"
              onClick={() => setParams({ tags: "" })}
            >
              标签
            </button>
          )}
        </div>
        {!tagging && (
          <Input
            type="search"
            className="@xl:w-72"
            placeholder={placeholder}
            aria-label={placeholder}
            maxLength={100}
            value={input}
            onChange={(event) => {
              setInput(event.target.value);
              if (!event.target.value.trim()) setSearch("");
            }}
          />
        )}
      </div>
      {tagging ? tags : children({ kind, q: search || undefined })}
    </div>
  );
  return bot ? (
    content
  ) : (
    <Page
      title="资料库"
      actions={
        <>
          {paths.home === "/" && (
            <Button asChild variant="outline">
              <Link to={paths.handoffs}>新人交接包</Link>
            </Button>
          )}
          {onImport && <ImportDoc onImport={onImport} />}
        </>
      }
    >
      {content}
    </Page>
  );
}

/** 取到的成果和翻页操作。团队资料库显示交付者，Bot 资料库允许单独删除。 */
export function LibraryResults({
  bot,
  bots,
  chats,
  filter,
  items,
  docs = [],
  onManage,
  onAccess,
  now,
  timezone,
  onDelete,
  more,
}: {
  bot?: Bot | undefined;
  bots: readonly Bot[];
  chats: readonly Chat[];
  filter: LibraryFilter;
  items: readonly Deliverable[];
  docs?: readonly DocSummary[];
  onManage?: ManageDoc | undefined;
  onAccess?: LoadAccess | undefined;
  now: number;
  timezone: string;
  onDelete: (item: Deliverable) => Promise<unknown> | void;
  more?:
    | {
        files: boolean;
        docs: boolean;
        loading: boolean;
        error?: string | undefined;
        onLoad: (files: boolean, docs: boolean) => void;
      }
    | undefined;
}) {
  const paths = usePaths();
  const { entries, loadFiles, loadDocs } = libraryEntries(items, docs, more?.files, more?.docs);
  const authors = new Map(bots.map((b) => [b.id, b]));
  if (!entries.length) {
    if (filter.q || filter.kind)
      return (
        <p role="status" className="py-12 text-center text-body-sm text-muted-foreground">
          {filter.kind === "trash" && !filter.q ? "文档回收站是空的" : "没有符合条件的资料"}
        </p>
      );
    return (
      <EmptyState botId={bot?.id ?? PLACEHOLDER_BOT_ID} title="还没有资料">
        让 Bot 在对话里交付文档、图片或其他文件，交付后会出现在这里。
        <StartActions kind="deliverables" bot={bot} />
      </EmptyState>
    );
  }
  return (
    <>
      {groupByDay(entries, (item) => item.at, now, timezone).map(({ group, items: list }) => (
        <section key={group} className="flex flex-col gap-2">
          <h2 className="text-label-md text-muted-foreground">{DAY_GROUP_TITLES[group]}</h2>
          <Card className="gap-0 overflow-hidden p-0">
            <ul className="@container">
              {list.map((entry) =>
                "doc" in entry ? (
                  <DocRow
                    key={"doc-" + entry.doc.id}
                    doc={entry.doc}
                    bots={bots}
                    team={!bot}
                    now={now}
                    onManage={onManage}
                    onAccess={onAccess}
                  />
                ) : (
                  <DeliverableRow
                    key={"file-" + entry.file.id}
                    item={entry.file}
                    bot={bot ? undefined : (authors.get(entry.file.botId) ?? "unknown")}
                    where={deliverableWhere(entry.file, chats, paths)}
                    now={now}
                    onDelete={bot ? () => onDelete(entry.file) : undefined}
                  />
                ),
              )}
            </ul>
          </Card>
        </section>
      ))}
      {more && (
        <div className="flex flex-col items-center gap-2">
          {more.error && (
            <p role="alert" className="text-label-sm text-destructive">
              没有取到：{more.error}
            </p>
          )}
          <Button
            variant="outline"
            size="sm"
            disabled={more.loading}
            onClick={() => more.onLoad(loadFiles, loadDocs)}
          >
            {more.loading ? "正在读取" : more.error ? "重试" : "显示更多"}
          </Button>
        </div>
      )}
    </>
  );
}
