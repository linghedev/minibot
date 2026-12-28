/** 发布说明的取材、草稿预览、正式阅读和历史对照。确认前的改动仅属于当前页面。 */
import { useState } from "react";
import { randomId } from "#lib/id.ts";
import { Link, useNavigate, useParams, useSearchParams } from "react-router";
import {
  publishReleaseSchema,
  releaseSections,
  type PublishRelease,
  type Release,
  type ReleaseSource,
  type ReleaseDraft,
  type ReleaseScope,
} from "@minibot/protocol/api";
import { Page, NotFound } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea, FieldHint, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectValue,
  SelectItem,
} from "#components/ui/select.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { changes, markdown, sourceUrl } from "./releases.logic.ts";

type Props = {
  history: Release[];
  sources: ReleaseSource[];
  generate: (scope: ReleaseScope) => Promise<ReleaseDraft>;
  publish: (body: PublishRelease) => Promise<Release>;
};
type Item = Release["items"][number];
const muted = "text-body-sm text-muted-foreground";
const panel = "space-y-4 rounded-lg border bg-card p-4 md:p-6";
function date(offset: number) {
  const d = new Date();
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}
function Source({ source }: { source: ReleaseSource }) {
  const p = usePaths();
  return (
    <a
      className="inline-flex max-w-full items-center gap-1 text-label-sm text-brand hover:underline"
      href={sourceUrl(p, source)}
      target="_blank"
      rel="noreferrer"
    >
      <Icon name="link" />
      <span className="truncate">
        {source.kind} · {source.label}
      </span>
    </a>
  );
}
function Contents({ items }: { items: Item[] }) {
  return (
    <div className="divide-y">
      {releaseSections.map((section) => {
        const entries = items.filter((i) => i.section === section);
        return (
          <section key={section} className="space-y-3 py-5">
            <h2 className="text-headline-sm">{section}</h2>
            {entries.length ? (
              <ul className="list-disc space-y-3 pl-5">
                {entries.map((i) => (
                  <li key={i.id}>
                    <p className="text-body-md whitespace-pre-wrap wrap-anywhere">{i.text}</p>
                    {i.source && <Source source={i.source} />}
                  </li>
                ))}
              </ul>
            ) : (
              <p className={muted}>暂无</p>
            )}
          </section>
        );
      })}
    </div>
  );
}

const key = (s: ReleaseSource) => s.kind + s.id;
function Picker({
  sources,
  generate,
  onDraft,
}: Pick<Props, "sources" | "generate"> & {
  onDraft: (draft: ReleaseDraft, title: string) => void;
}) {
  const [manual, setManual] = useState(false);
  const [start, setStart] = useState(() => date(-6));
  const [end, setEnd] = useState(() => date(0));
  const [selected, setSelected] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const action = useAction(async () => {
    const until = new Date(end + "T00:00");
    until.setDate(until.getDate() + 1);
    const scope = manual
      ? {
          sources: sources
            .filter((s) => selected.includes(key(s)))
            .map(({ kind, id }) => ({ kind, id })),
        }
      : { start: new Date(start + "T00:00").getTime(), end: until.getTime() };
    onDraft(await generate(scope), (manual ? date(0) : start + " 至 " + end) + " 发布说明");
  });
  return (
    <form
      className={panel}
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="text-headline-sm">生成草稿</h2>
        <div className="flex gap-1 rounded-full bg-muted p-1">
          {["按日期", "选择来源"].map((label) => (
            <Button
              key={label}
              type="button"
              size="sm"
              variant={manual === (label === "选择来源") ? "outline" : "ghost"}
              aria-pressed={manual === (label === "选择来源")}
              onClick={() => {
                setManual(label === "选择来源");
                action.reset();
              }}
            >
              {label}
            </Button>
          ))}
        </div>
      </div>
      {manual ? (
        <>
          <Input
            aria-label="搜索来源"
            placeholder="搜索对话、文档或成果"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
          <div className="max-h-64 overflow-y-auto">
            {sources
              .filter(
                (s) =>
                  s.kind.toLowerCase().includes(search.trim().toLowerCase()) ||
                  s.label.toLowerCase().includes(search.trim().toLowerCase()),
              )
              .map((s) => (
                <label
                  className="flex cursor-pointer items-center gap-3 rounded-md px-2 py-2 hover:bg-accent"
                  key={key(s)}
                >
                  <input
                    type="checkbox"
                    checked={selected.includes(key(s))}
                    onChange={(e) =>
                      setSelected(
                        e.target.checked
                          ? [...selected, key(s)]
                          : selected.filter((k) => k !== key(s)),
                      )
                    }
                  />
                  <span className={muted}>{s.kind}</span>
                  <span className="min-w-0 truncate text-body-md">{s.label}</span>
                </label>
              ))}
            <p className="hidden py-3 text-body-sm text-muted-foreground only:block">
              没有匹配的来源
            </p>
          </div>
        </>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <Label>
            开始日期
            <Input
              type="date"
              required
              value={start}
              max={end}
              onChange={(e) => setStart(e.target.value)}
            />
          </Label>
          <Label>
            结束日期（含当天）
            <Input
              type="date"
              required
              value={end}
              min={start}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Label>
        </div>
      )}
      <p className={muted}>
        从对话消息、已交付文档和成果备注中按关键词提取。当前没有独立的需求模块。
      </p>
      {action.error && <FieldHint error>{action.error}</FieldHint>}
      <div className="flex flex-wrap items-center justify-end gap-2">
        {manual && <span className={muted}>已选 {selected.length} 项</span>}
        <Button
          type="button"
          variant="ghost"
          onClick={() => onDraft({ items: [], truncated: false }, "")}
        >
          手动撰写
        </Button>
        <Button type="submit" disabled={action.pending || (manual && !selected.length)}>
          {action.pending ? "正在提取…" : "生成草稿"}
        </Button>
      </div>
    </form>
  );
}

function Editor({
  sources,
  initial,
  notice,
  publish,
  cancel,
}: {
  sources: ReleaseSource[];
  initial: PublishRelease;
  notice: string;
  publish: Props["publish"];
  cancel: () => void;
}) {
  const [draft, setDraft] = useState(initial);
  const [preview, setPreview] = useState(false);
  const [problem, setProblem] = useState<string>();
  const navigate = useNavigate();
  const p = usePaths();
  const action = useAction(async () => {
    const saved = await publish(draft);
    navigate(p.release(saved.id, saved.version));
  });
  function update(id: string, values: Partial<Item>) {
    setDraft({ ...draft, items: draft.items.map((i) => (i.id === id ? { ...i, ...values } : i)) });
  }
  return (
    <Page
      narrow
      key={preview ? "preview" : "edit"}
      title={preview ? "确认发布说明" : "编辑草稿"}
      description={
        preview ? "确认后团队所有成员都能查看此版本。" : "草稿仅保留在当前页面，离开后会丢失。"
      }
      actions={
        <Button variant="ghost" disabled={action.pending} onClick={cancel}>
          放弃草稿
        </Button>
      }
    >
      {preview ? (
        <article className={panel}>
          <h2 className="text-headline-lg wrap-anywhere">{draft.title}</h2>
          <Contents items={draft.items} />
        </article>
      ) : (
        <>
          {notice && <p className={muted}>{notice}</p>}
          <Label>
            标题
            <Input
              value={draft.title}
              placeholder="例如 1.2 版发布说明"
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
            />
          </Label>
          {releaseSections.map((section) => (
            <section key={section} className={panel}>
              <div className="flex items-center justify-between">
                <h2 className="text-headline-sm">{section}</h2>
                <Button
                  size="sm"
                  variant="outline"
                  aria-label={"添加" + section + "条目"}
                  onClick={() =>
                    setDraft({
                      ...draft,
                      items: [...draft.items, { id: randomId(), section, text: "" }],
                    })
                  }
                >
                  <Icon name="plus" />
                  添加条目
                </Button>
              </div>
              {draft.items
                .filter((i) => i.section === section)
                .map((i) => (
                  <div key={i.id} className="space-y-2">
                    <Textarea
                      aria-label={section + "内容"}
                      value={i.text}
                      onChange={(e) => update(i.id, { text: e.target.value })}
                    />
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0">
                        {i.source ? (
                          <div className="flex items-center gap-1">
                            <Source source={i.source} />
                            <Button
                              variant="ghost"
                              size="icon-sm"
                              aria-label="移除来源"
                              onClick={() => update(i.id, { source: undefined })}
                            >
                              <Icon name="close" />
                            </Button>
                          </div>
                        ) : sources.length ? (
                          <Select
                            value=""
                            onValueChange={(value) =>
                              update(i.id, { source: sources.find((s) => key(s) === value) })
                            }
                          >
                            <SelectTrigger aria-label="补充来源">
                              <SelectValue placeholder="补充来源（可选）" />
                            </SelectTrigger>
                            <SelectContent>
                              {sources.map((s) => (
                                <SelectItem key={key(s)} value={key(s)}>
                                  {s.kind} · {s.label}
                                </SelectItem>
                              ))}
                            </SelectContent>
                          </Select>
                        ) : (
                          <span className={muted}>手动补充</span>
                        )}
                      </div>
                      <div className="flex items-center gap-2">
                        <Select
                          value={section}
                          onValueChange={(value) =>
                            update(i.id, { section: value as Item["section"] })
                          }
                        >
                          <SelectTrigger aria-label="移动到分类">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {releaseSections.map((s) => (
                              <SelectItem key={s} value={s}>
                                {s}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setDraft({
                              ...draft,
                              items: draft.items.filter((item) => item.id !== i.id),
                            })
                          }
                        >
                          移除
                        </Button>
                      </div>
                    </div>
                  </div>
                ))}
            </section>
          ))}
        </>
      )}
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-4">
        {(problem || action.error) && <FieldHint error>{problem || action.error}</FieldHint>}
        {preview ? (
          <>
            <Button
              variant="outline"
              disabled={action.pending}
              onClick={() => {
                action.reset();
                setPreview(false);
              }}
            >
              继续编辑
            </Button>
            <Button disabled={action.pending} onClick={() => void action.run()}>
              {action.pending ? "正在发布…" : "确认发布"}
            </Button>
          </>
        ) : (
          <Button
            onClick={() => {
              const error = schemaProblem(publishReleaseSchema, draft);
              setProblem(error);
              if (!error) setPreview(true);
            }}
          >
            预览并确认
          </Button>
        )}
      </div>
    </Page>
  );
}

function download(note: Release, p: ReturnType<typeof usePaths>) {
  const link = document.createElement("a");
  link.href = URL.createObjectURL(
    new Blob([markdown(note, p, window.location.origin)], { type: "text/markdown;charset=utf-8" }),
  );
  link.download = note.title + "-v" + note.version + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}
function stamp(r: Release) {
  return (
    "第 " + r.version + " 版 · " + r.author + " · " + new Date(r.createdAt).toLocaleString("zh-CN")
  );
}

/** 正式地址默认打开最新版本，指定版本的链接始终显示当时的内容。 */
export function ReleasesView({ history, sources, generate, publish }: Props) {
  const { releaseId } = useParams();
  const navigate = useNavigate();
  const [query] = useSearchParams();
  const p = usePaths();
  const [draft, setDraft] = useState<PublishRelease>();
  const [notice, setNotice] = useState("");
  const [compare, setCompare] = useState(false);
  const versions = history.filter((r) => r.id === releaseId);
  const current = query.has("version")
    ? versions.find((r) => String(r.version) === query.get("version"))
    : versions[0];
  const previous = versions.find((r) => r.version === (current?.version ?? 0) - 1);
  const latest = [...new Map(history.toReversed().map((r) => [r.id, r])).values()].toSorted(
    (a, b) => b.createdAt - a.createdAt,
  );
  if (draft)
    return (
      <Editor
        sources={sources}
        initial={draft}
        notice={notice}
        publish={publish}
        cancel={() => setDraft(undefined)}
      />
    );
  if (!releaseId)
    return (
      <Page narrow title="发布说明" description="整理团队改动，核对后发布。">
        <Picker
          sources={sources}
          generate={generate}
          onDraft={({ items, truncated }, title) => {
            setDraft({ items, title });
            setNotice(
              truncated
                ? "内容已截取，最多读取最近 1000 条消息、生成 100 条，每条最多 1500 字。可缩小范围重试。"
                : !items.length && title
                  ? "未找到明确的改动。可以手动添加条目，或放弃草稿后重新选择来源。"
                  : "",
            );
          }}
        />
        <section className="space-y-3">
          <h2 className="text-headline-sm">发布历史</h2>
          {latest.length ? (
            <div className="divide-y rounded-lg border bg-card">
              {latest.map((r) => (
                <Link
                  key={r.id}
                  to={p.release(r.id)}
                  className="block space-y-1 p-4 hover:bg-accent"
                >
                  <h3 className="text-label-lg wrap-anywhere">{r.title}</h3>
                  <p className={muted}>
                    {stamp(r)} · {r.items.length} 条
                  </p>
                </Link>
              ))}
            </div>
          ) : (
            <p className={muted}>还没有正式发布的说明。</p>
          )}
        </section>
      </Page>
    );
  if (!current)
    return (
      <Page title="发布说明">
        <Link to={p.releases}>返回发布历史</Link>
        <NotFound what="版本" />
      </Page>
    );
  return (
    <Page
      narrow
      title="发布说明"
      actions={
        <Button asChild variant="outline">
          <Link to={p.releases}>返回发布历史</Link>
        </Button>
      }
    >
      <article className={panel}>
        <h2 className="text-headline-lg wrap-anywhere">{current.title}</h2>
        <p className={muted}>{stamp(current)}</p>
        <div className="flex flex-wrap items-center gap-2">
          {versions.length > 1 && (
            <div className="w-28">
              <Select
                value={String(current.version)}
                onValueChange={(v) => {
                  navigate(p.release(current.id, Number(v)));
                }}
              >
                <SelectTrigger aria-label="历史版本">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {versions.map((r) => (
                    <SelectItem key={r.version} value={String(r.version)}>
                      第 {r.version} 版
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {previous && (
            <Button variant="outline" onClick={() => setCompare(!compare)}>
              {compare ? "查看全文" : "对照上一版"}
            </Button>
          )}
          <Button variant="outline" onClick={() => download(current, p)}>
            <Icon name="download" />
            导出 Markdown
          </Button>
          {current === versions[0] ? (
            <Button
              onClick={() =>
                setDraft({
                  title: current.title,
                  items: current.items,
                  base: { id: current.id, version: current.version },
                })
              }
            >
              编辑新版
            </Button>
          ) : (
            <Button asChild>
              <Link to={p.release(current.id)}>打开最新版</Link>
            </Button>
          )}
        </div>
        {compare && previous ? (
          <Comparison before={previous} after={current} />
        ) : (
          <Contents items={current.items} />
        )}
      </article>
    </Page>
  );
}
function Comparison({ before, after }: { before: Release; after: Release }) {
  const rows = changes(before, after);
  return (
    <div className="divide-y">
      <div className="grid grid-cols-2 gap-3 py-3 text-label-md">
        <span>第 {before.version} 版</span>
        <span>第 {after.version} 版</span>
      </div>
      {rows.length ? (
        rows.map((row) => (
          <div
            key={row.id}
            className="grid grid-cols-2 gap-3 py-3 text-body-sm whitespace-pre-wrap wrap-anywhere"
          >
            <div className="text-muted-foreground">{row.old ? <del>{row.old}</del> : "—"}</div>
            <div>{row.next || "已移除"}</div>
          </div>
        ))
      ) : (
        <p className={muted}>标题和条目没有变化。</p>
      )}
    </div>
  );
}
