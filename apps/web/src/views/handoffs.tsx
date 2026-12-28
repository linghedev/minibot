/** 交接包从选材到发布的界面。编辑时固定基准版本，后台刷新不会改变草稿。 */
import {
  publishHandoffSchema,
  type Handoff,
  type HandoffSummary,
  type PublishHandoff,
} from "@minibot/protocol/api";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, Textarea } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { extendDraft, markdown, sections, sourceUrl, type Material } from "#lib/handoffs/draft.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

const kinds = { chat: "群聊", bot: "对话", doc: "文档", file: "成果" };
const meta = (item: HandoffSummary) =>
  `第 ${item.version} 版 · ${item.publisher} · ${new Date(item.createdAt).toLocaleString("zh-CN")}`;
const sourceKey = (source: Material["source"]) => source.kind + ":" + source.id;

/** 每份只显示最新发布记录。 */
export function HandoffList({ items }: { items: HandoffSummary[] }) {
  const paths = usePaths();
  return (
    <Page
      narrow
      title="新人交接包"
      description="把项目背景、结论和待办整理给接手的同事。"
      actions={
        <Button asChild>
          <Link to={paths.handoff("new")}>新建交接包</Link>
        </Button>
      }
    >
      {items.length ? (
        <div className="divide-y rounded-lg border bg-card">
          {items.map((item) => (
            <Link
              to={paths.handoff(item.id)}
              key={item.id}
              className="block space-y-1 p-5 hover:bg-accent"
            >
              <h2 className="wrap-anywhere text-headline-md">{item.title}</h2>
              <p className="text-body-sm text-muted-foreground">{meta(item)}</p>
            </Link>
          ))}
        </div>
      ) : (
        <p className="rounded-lg border p-8 text-center text-body-sm text-muted-foreground">
          还没有交接包。新建时可以一起选择对话、文档和成果。
        </p>
      )}
      <Link to={paths.library} className="text-body-sm text-brand">
        返回资料库
      </Link>
    </Page>
  );
}

/** 文档和文件各自翻页，失败时保留选择。 */
export function ButtonMore({
  label,
  pending,
  error,
  load,
}: {
  label: string;
  pending: boolean;
  error: string;
  load: () => void;
}) {
  return (
    <div>
      {error && <p role="alert">{error}</p>}
      <Button variant="outline" disabled={pending} onClick={load}>
        {pending ? "加载中…" : "更多" + label}
      </Button>
    </div>
  );
}

/** 搜索不清除其他已选资料。 */
export function Picker({
  items,
  onGenerate,
  onBack,
  more,
}: {
  items: Material[];
  onBack: (() => void) | undefined;
  onGenerate: (items: Material[]) => Promise<void>;
  more: ReactNode;
}) {
  const paths = usePaths();
  const [search, setSearch] = useState("");
  const [selected, setSelected] = useState<string[]>([]);
  const chosen = items.filter((item) => selected.includes(sourceKey(item.source)));
  const generate = useAction(() => onGenerate(chosen));
  const filtered = items.filter(({ source, bot, member }) =>
    [source.name, kinds[source.kind], bot, member]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <Page
      narrow
      title="选择交接资料"
      description="每个对话摘录最近 200 条消息，附上其中的文档和成果链接。也可以单独选择资料。"
    >
      <Input
        aria-label="搜索交接资料"
        placeholder="搜索已加载的资料、对话或 Bot"
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="sticky top-0 flex flex-wrap items-center justify-between gap-2 bg-background py-2">
        {onBack ? (
          <Button variant="ghost" onClick={onBack}>
            返回编辑
          </Button>
        ) : (
          <Button asChild variant="ghost">
            <Link to={paths.handoffs}>返回列表</Link>
          </Button>
        )}
        <Button disabled={!chosen.length || generate.pending} onClick={() => void generate.run()}>
          {generate.pending ? "整理中…" : `${onBack ? "追加摘录" : "生成草稿"}（${chosen.length}）`}
        </Button>
      </div>
      {generate.error && (
        <p role="alert" className="text-destructive">
          {generate.error}
        </p>
      )}
      <div className="divide-y rounded-lg border bg-card">
        {filtered.map(({ source, bot, member, note }) => {
          const key = sourceKey(source);
          return (
            <label
              key={key}
              className="flex cursor-pointer items-center gap-3 p-4 hover:bg-accent has-checked:bg-selected"
            >
              <input
                type="checkbox"
                checked={selected.includes(key)}
                disabled={generate.pending}
                onChange={(e) =>
                  setSelected(
                    e.target.checked ? [...selected, key] : selected.filter((k) => k !== key),
                  )
                }
              />
              <span className="text-label-md text-muted-foreground">{kinds[source.kind]}</span>
              <span className="min-w-0 flex-1">
                <span className="block wrap-anywhere text-body-md">{source.name}</span>
                {note && (
                  <span className="block truncate text-body-sm text-muted-foreground">{note}</span>
                )}
              </span>
              {(bot || member) && source.kind !== "bot" && (
                <span className="max-w-1/3 truncate text-body-sm text-muted-foreground">
                  {bot ?? member}
                </span>
              )}
            </label>
          );
        })}
        {!filtered.length && (
          <p className="p-6 text-body-sm text-muted-foreground">
            {items.length ? "没有匹配的资料" : "还没有可选的资料。先创建对话或导入文档。"}
          </p>
        )}
      </div>
      <div className="flex gap-2">{more}</div>
    </Page>
  );
}

type RenderPicker = (onDraft: (draft: PublishHandoff) => void, onBack: () => void) => ReactNode;
type Save = (draft: PublishHandoff) => Promise<void>;

function Sources({
  sources,
  remove,
}: {
  sources: PublishHandoff["sources"];
  remove?: (key: string) => void;
}) {
  return (
    <div className="divide-y">
      {sources.map((source) => (
        <div key={sourceKey(source)} className="flex items-center gap-3 py-2 text-body-sm">
          <span className="shrink-0 text-muted-foreground">{kinds[source.kind]}</span>
          <a
            className="flex-1 wrap-anywhere text-brand hover:underline"
            href={sourceUrl(source)}
            target="_blank"
            rel="noreferrer"
          >
            {source.name}
          </a>
          {remove && (
            <Button size="sm" variant="ghost" onClick={() => remove(sourceKey(source))}>
              移除链接
            </Button>
          )}
        </div>
      ))}
    </div>
  );
}

/** 发布前所有摘录均可删改，移除链接不会删除原资料。 */
export function Editor({
  initial,
  onCancel,
  onPublish,
  picker,
}: {
  initial: PublishHandoff;
  onCancel: () => void;
  onPublish: Save;
  picker: RenderPicker;
}) {
  const [adding, setAdding] = useState(false);
  const [draft, setDraft] = useState(initial);
  const save = useAction(async () => {
    const problem = schemaProblem(publishHandoffSchema, draft);
    if (problem) throw new Error(problem);
    await onPublish(draft);
  });
  if (adding)
    return picker(
      (extra) => {
        setDraft(extendDraft(draft, extra));
        setAdding(false);
      },
      () => setAdding(false),
    );
  return (
    <Page
      narrow
      actions={
        <Button variant="outline" disabled={save.pending} onClick={() => setAdding(true)}>
          追加资料
        </Button>
      }
      title={draft.base ? "更新交接包" : "编辑交接草稿"}
      description="请核对摘录，删去过时或不宜分享的内容。离开页面后草稿不会保留。"
    >
      <fieldset disabled={save.pending} className="grid min-w-0 gap-5">
        <Label>
          交接包标题
          <Input
            value={draft.title}
            onChange={(e) => setDraft({ ...draft, title: e.target.value })}
          />
        </Label>
        {sections.map(([key, label]) => (
          <div className="space-y-2" key={key}>
            <Label htmlFor={key}>{label}</Label>
            <Textarea
              id={key}
              placeholder={key === "background" ? "概括目标和当前进展" : "可补充或留空"}
              value={draft[key]}
              onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
            />
          </div>
        ))}
        {draft.sources.length > 0 && (
          <div>
            <h2 className="text-headline-md">来源链接</h2>
            <Sources
              sources={draft.sources}
              remove={(key) =>
                setDraft({
                  ...draft,
                  sources: draft.sources.filter((item) => sourceKey(item) !== key),
                })
              }
            />
          </div>
        )}
      </fieldset>
      {save.error && (
        <p role="alert" className="text-destructive">
          {save.error}
        </p>
      )}
      <div className="flex flex-wrap items-center justify-end gap-3">
        <span className="mr-auto text-body-sm text-muted-foreground">发布后全体团队成员可见</span>
        <Button variant="ghost" disabled={save.pending} onClick={onCancel}>
          取消
        </Button>
        <Button disabled={save.pending} onClick={() => void save.run()}>
          {save.pending ? "发布中…" : "确认发布"}
        </Button>
      </div>
    </Page>
  );
}

function download(pack: Handoff) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([markdown(pack, location.origin)], { type: "text/markdown;charset=utf-8" }),
  );
  a.download = pack.title + "-v" + pack.version + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 对照时只列出有变化的章节，并可单独打开上一版。 */
export function HandoffReader({
  current,
  previous,
  onPublish,
  picker,
}: {
  current: Handoff;
  previous: Handoff | undefined;
  onPublish: Save;
  picker: RenderPicker;
}) {
  const paths = usePaths();
  const [mode, setMode] = useState<"current" | "previous" | "diff">("current");
  const [editing, setEditing] = useState<PublishHandoff>();
  const copy = useAction(() => navigator.clipboard.writeText(location.href));
  if (editing)
    return (
      <Editor
        picker={picker}
        initial={editing}
        onCancel={() => setEditing(undefined)}
        onPublish={async (draft) => {
          await onPublish(draft);
          setEditing(undefined);
          setMode("current");
        }}
      />
    );
  const pack = mode === "previous" && previous ? previous : current;
  const diff = mode === "diff" ? previous : undefined;
  const sourcesChanged = JSON.stringify(previous?.sources) !== JSON.stringify(current.sources);
  const fields = [["title", "标题"], ...sections] as const;
  return (
    <Page
      narrow
      title="新人交接包"
      actions={
        <Button asChild variant="outline">
          <Link to={paths.handoffs}>全部交接包</Link>
        </Button>
      }
    >
      <div className="space-y-3">
        <h2 className="wrap-anywhere text-headline-lg">{pack.title}</h2>
        <p className="text-body-sm text-muted-foreground">{meta(pack)}</p>
        <div className="flex flex-wrap gap-2">
          {mode === "current" && (
            <>
              <Button
                onClick={() =>
                  setEditing({ ...current, base: { id: current.id, version: current.version } })
                }
              >
                更新交接包
              </Button>
              <Button variant="outline" onClick={() => void copy.run()}>
                {copy.done ? "已复制" : "复制团队链接"}
              </Button>
            </>
          )}
          {!diff && (
            <Button variant="outline" onClick={() => download(pack)}>
              导出 Markdown
            </Button>
          )}
        </div>
        {copy.error && <p role="alert">{copy.error}</p>}
      </div>
      {previous && (
        <div className="flex flex-wrap gap-1 border-b pb-3">
          {(
            [
              ["current", "当前版"],
              ["previous", "上一版"],
              ["diff", "查看变化"],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={mode === key ? "attach" : "ghost"}
              aria-pressed={mode === key}
              onClick={() => setMode(key)}
            >
              {label}
            </Button>
          ))}
        </div>
      )}
      {fields.map(([key, label]) => {
        if (diff ? diff[key] === pack[key] : key === "title") return null;
        return (
          <section key={key} className="space-y-2">
            <h3 className="text-headline-md">{label}</h3>
            {diff && (
              <p className="rounded-md bg-muted p-3 text-body-sm whitespace-pre-wrap text-muted-foreground wrap-anywhere">
                上一版 · {diff[key] || "暂无"}
              </p>
            )}
            <p className="text-body-md whitespace-pre-wrap wrap-anywhere">
              {diff && "当前版 · "}
              {pack[key] || "暂无"}
            </p>
          </section>
        );
      })}
      {diff && !sourcesChanged && fields.every(([key]) => diff[key] === pack[key]) && (
        <p>两版内容相同</p>
      )}
      {(!diff || sourcesChanged) && (
        <section className="border-t pt-4">
          <h3 className="text-headline-md">来源链接</h3>
          {diff && (
            <>
              <p>上一版</p>
              <Sources sources={diff.sources} />
              <p>当前版</p>
            </>
          )}
          <Sources sources={pack.sources} />
          {!pack.sources.length && <p>暂无</p>}
        </section>
      )}
    </Page>
  );
}
