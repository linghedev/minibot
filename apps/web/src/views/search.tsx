/** 侧栏全局搜索。按命中结果生成作者选项，筛选不再读取文件。 */
import type { FileRef, SearchHit, SearchResults } from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { FilePreviewDialog } from "#components/files/file-preview.tsx";
import { Match } from "#components/search-highlight.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { docEntry } from "#lib/docs/history.ts";
import { fileAction, fileUrl } from "#lib/files/files.ts";
import { messageAnchor, usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";

const labels = {
  direct: "Bot 对话",
  group: "群聊",
  doc: "Minibot Doc",
  file: "成果文件",
  skill: "技能",
};

function Filter({
  label,
  value,
  options,
  change,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  change: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([key, name]) => (
          <SelectItem key={key} value={key}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Result({
  hit,
  q,
  now,
  close,
  preview,
}: {
  hit: SearchHit;
  q: string;
  now: number;
  close: (hit: SearchHit) => void;
  preview: (file: FileRef) => void;
}) {
  const paths = usePaths();
  const className = "block w-full rounded-lg px-2.5 py-2 text-left hover:bg-accent";
  const content = (
    <>
      <span className="block truncate text-label-md font-medium">
        <Match text={hit.title} q={q} />
      </span>
      <span className="mt-1 line-clamp-3 text-body-sm wrap-anywhere text-muted-foreground">
        <Match text={hit.snippet} q={q} />
      </span>
      <span className="mt-1 flex gap-2 text-label-sm text-muted-foreground">
        <span className="min-w-0 flex-1 truncate">
          {hit.author}
          {hit.context !== hit.title && hit.author !== hit.context && " · " + hit.context}
        </span>
        <time dateTime={new Date(hit.at).toISOString()}>{formatTime(hit.at, now)}</time>
      </span>
    </>
  );
  if (hit.kind === "file") {
    const action = fileAction(hit.file);
    return action === "preview" ? (
      <button className={className} onClick={() => preview(hit.file)}>
        {content}
      </button>
    ) : (
      <a
        className={className}
        href={fileUrl(hit.file.id, action === "pdf")}
        target="_blank"
        rel="noreferrer"
      >
        {content}
      </a>
    );
  }
  const to =
    hit.kind === "direct"
      ? paths.botMessage(hit.target, hit.id)
      : hit.kind === "group"
        ? paths.chatMessage(hit.target, hit.id)
        : hit.kind === "doc"
          ? paths.doc(hit.id)
          : paths.skill(hit.id);
  return (
    <Link
      className={className}
      to={to}
      state={{
        highlight: q,
        anchor: "target" in hit ? messageAnchor(hit.id) : undefined,
        ...(hit.kind === "doc" && docEntry),
      }}
      onClick={(event) => {
        if (!event.ctrlKey && !event.metaKey && !event.shiftKey && !event.altKey) close(hit);
      }}
    >
      {content}
    </Link>
  );
}

/** 由外框传入当前关键词的结果。换词后重新展示全部类型。 */
export function SearchView({
  data,
  q,
  now,
  close,
  replace,
}: {
  data: SearchResults;
  q: string;
  now: number;
  close: (hit: SearchHit) => void;
  replace: (q: string) => void;
}) {
  const [kind, setKind] = useState("all");
  const [days, setDays] = useState("all");
  const [author, setAuthor] = useState("all");
  const [file, preview] = useState<FileRef>();
  const [limits, setLimits] = useState<Record<string, number>>({});
  if (!data.items.length)
    return (
      <div className="space-y-2 px-2 py-3 text-body-sm text-muted-foreground" role="status">
        <p>没有找到相关内容</p>
        {data.suggestions.length ? (
          <div>
            试试
            {data.suggestions.map((word) => (
              <Button key={word} size="sm" variant="ghost" onClick={() => replace(word)}>
                {word}
              </Button>
            ))}
          </div>
        ) : (
          <p>试试更短的关键词或其他写法</p>
        )}
      </div>
    );
  const authors = Object.fromEntries(
    data.items.map((h) => [
      h.authorKey,
      (h.authorKey.startsWith("bot-") ? "Bot · " : "") + h.author,
    ]),
  );
  const items = data.items.filter(
    (h) =>
      (kind === "all" || kind === h.kind) &&
      (days === "all" || h.at >= now - Number(days) * 86400000) &&
      (author === "all" || author === h.authorKey),
  );
  const groups = Object.entries(labels).map(([key, label]) => ({
    key,
    label,
    hits: items.filter((h) => h.kind === key),
  }));
  return (
    <>
      <div className="sticky top-0 z-10 space-y-2 bg-sidebar py-2">
        <div className="grid grid-cols-2 gap-1">
          <Filter
            label="内容类型"
            options={{ all: "全部类型", ...labels }}
            value={kind}
            change={setKind}
          />
          <Filter
            label="时间范围"
            options={{
              all: "不限时间",
              "1": "近一天",
              "7": "近七天",
              "30": "近一月",
              "90": "近三月",
            }}
            value={days}
            change={setDays}
          />
        </div>
        <Filter
          label="Bot 或成员"
          options={{ all: "全部 Bot 和成员", ...authors }}
          value={author}
          change={setAuthor}
        />
      </div>
      {!items.length && (
        <div className="p-2 text-body-sm text-muted-foreground">
          当前筛选下没有结果
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              setKind("all");
              setDays("all");
              setAuthor("all");
            }}
          >
            清除筛选
          </Button>
        </div>
      )}
      {groups.map(
        ({ key, label, hits }) =>
          hits.length > 0 && (
            <section key={key}>
              <h2 className="px-2.5 pt-3 pb-1 text-label-sm text-muted-foreground">
                {label} · {hits.length}
              </h2>
              {hits.slice(0, limits[key] ?? 8).map((hit) => (
                <Result key={hit.id} hit={hit} q={q} now={now} close={close} preview={preview} />
              ))}
              {hits.length > (limits[key] ?? 8) && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={() => setLimits({ ...limits, [key]: (limits[key] ?? 8) + 20 })}
                >
                  显示更多
                </Button>
              )}
            </section>
          ),
      )}
      {file && (
        <FilePreviewDialog
          file={file}
          open
          keyword={q}
          onOpenChange={(open) => {
            if (!open) preview(undefined);
          }}
        />
      )}
    </>
  );
}
