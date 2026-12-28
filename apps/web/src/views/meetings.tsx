/** 会议原文导入、团队历史和逐条审核。表单暂存本地修改，只有确认过的内容可以导出。 */
import {
  createMeetingSchema,
  reviewMeetingSchema,
  type CreateMeeting,
  type Meeting,
  type MeetingItem,
  type MeetingSummary,
  type ReviewMeeting,
} from "@minibot/protocol/api";
import { useRef, useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { minutes, sections } from "./meetings.logic.ts";

const area = "w-full resize-y rounded-md border bg-card p-3 text-body-md";
const muted = "text-body-sm text-muted-foreground";

function TaskDetail({ item }: { item: MeetingItem }) {
  return (
    <p className={muted}>
      {item.done && "已完成 · "}
      {item.confirmed ? "负责人" : "建议负责人"}：{item.owner || "待定"}　
      {item.confirmed ? "截止" : "建议截止"}：{item.due || "待定"}
    </p>
  );
}

/** 原文与草稿均为团队共享，历史记录按导入时间排列。 */
export function MeetingsView({
  history,
  onCreate,
}: {
  history: MeetingSummary[];
  onCreate: (input: CreateMeeting) => Promise<void>;
}) {
  const paths = usePaths();
  const [title, setTitle] = useState("");
  const [source, setSource] = useState("");
  const file = useRef<HTMLInputElement>(null);
  const [tab, setTab] = useState<"history" | "decision" | "task">("history");
  const create = useAction(async () => {
    const problem = schemaProblem(createMeetingSchema, { title, source });
    if (problem) throw new Error(problem);
    await onCreate({ title, source });
  });
  const upload = useAction(async (f: File) => {
    if (!/\.(md|markdown|txt)$/i.test(f.name)) throw new Error("请选择 Markdown 或 TXT 文件");
    if (f.size > 240000) throw new Error("会议记录最多 60000 个字符");
    const value = await f.text();
    const problem = schemaProblem(createMeetingSchema.shape.source, value);
    if (problem) throw new Error(problem);
    if (source && !window.confirm("用文件内容替换已输入的会议记录？")) return;
    setSource(value);
    setTitle(title || f.name.replace(/\.[^.]+$/, ""));
    create.reset();
  });
  const rows = history.flatMap((m) =>
    tab === "history"
      ? [{ meeting: m, item: undefined as MeetingItem | undefined }]
      : m.records.filter((i) => i.kind === tab).map((item) => ({ meeting: m, item })),
  );
  return (
    <Page
      narrow
      title="会议记录"
      description="原文和草稿对团队可见。逐条确认后，决定和待办会收录在本页。"
    >
      <div className="space-y-3">
        <Input
          aria-label="会议标题"
          placeholder="会议标题（可选）"
          value={title}
          onChange={(e) => setTitle(e.target.value)}
        />
        <textarea
          className={area}
          rows={7}
          aria-label="会议原文"
          placeholder={
            "粘贴会议记录、聊天摘录或纪要，例如\n讨论：新成员安装步骤太多\n决定：下个版本提供快速安装包\n待办：小林负责周五前更新安装文档"
          }
          value={source}
          onChange={(e) => {
            setSource(e.target.value);
            create.reset();
            upload.reset();
          }}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <input
            hidden
            ref={file}
            type="file"
            accept=".md,.markdown,.txt"
            onChange={(e) => {
              const f = e.target.files?.[0];
              if (f) void upload.run(f);
              e.target.value = "";
            }}
          />
          <Button
            variant="outline"
            disabled={upload.pending || create.pending}
            onClick={() => file.current?.click()}
          >
            {upload.pending ? "读取中" : "导入 Markdown / TXT"}
          </Button>
          <Button disabled={create.pending || upload.pending} onClick={() => void create.run()}>
            {create.pending ? "整理中" : "整理为草稿"}
          </Button>
        </div>
        {(create.error || upload.error) && (
          <p role="alert" className="text-destructive">
            {create.error || upload.error}
          </p>
        )}
      </div>
      <section className="border-t pt-5">
        <div className="flex flex-wrap gap-1">
          {(
            [
              ["history", "历史记录"],
              ["decision", "决策记录"],
              ["task", "团队待办"],
            ] as const
          ).map(([key, label]) => (
            <Button
              key={key}
              aria-pressed={tab === key}
              variant={tab === key ? "outline-muted" : "ghost"}
              onClick={() => setTab(key)}
            >
              {label}
            </Button>
          ))}
        </div>
        <div className="mt-3 divide-y">
          {rows.map(({ meeting: m, item }) => (
            <Link
              className="block space-y-1 rounded-md px-3 py-4 wrap-anywhere hover:bg-accent"
              key={item?.id ?? m.id}
              to={paths.meeting(m.id)}
            >
              <p className="text-headline-sm">{item?.text ?? m.title}</p>
              {item?.kind === "task" && <TaskDetail item={item} />}
              <p className={muted}>
                {item ? m.title + " · " : m.pending ? m.pending + " 条待确认 · " : "已整理 · "}
                {new Date(m.createdAt).toLocaleString("zh-CN")}
              </p>
            </Link>
          ))}
        </div>
        {!rows.length && (
          <p className="py-8 text-center text-body-sm text-muted-foreground">
            {tab === "history"
              ? "还没有会议记录"
              : tab === "decision"
                ? "还没有已确认的决定"
                : "还没有已确认的待办"}
          </p>
        )}
      </section>
    </Page>
  );
}

function download(meeting: Meeting) {
  const url = URL.createObjectURL(
    new Blob([minutes(meeting)], { type: "text/markdown;charset=utf-8" }),
  );
  const a = document.createElement("a");
  a.href = url;
  a.download = meeting.title + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

type Draft = ReviewMeeting["change"] & { action: "edit" | "add" };

/** 每次只打开一个编辑器，修改已确认内容会撤回原确认。 */
export function MeetingReview({
  meeting,
  onReview,
}: {
  meeting: Meeting;
  onReview: (body: ReviewMeeting) => Promise<void>;
}) {
  const paths = usePaths();
  const [draft, setDraft] = useState<Draft>();
  const [revision, setRevision] = useState(meeting.revision);
  const start = (next: Draft) => {
    setRevision(meeting.revision);
    setDraft(next);
  };
  const save = useAction(async (change: ReviewMeeting["change"]) => {
    const body = { revision: draft ? revision : meeting.revision, change };
    const problem = schemaProblem(reviewMeetingSchema, body);
    if (problem) throw new Error(problem);
    await onReview(body);
    setDraft(undefined);
  });
  const count = meeting.items.filter((i) => i.confirmed).length;
  const busy = save.pending || !!draft;
  function editor(confirmed: boolean) {
    if (!draft) return null;
    const item = draft.item;
    const update = (value: Partial<typeof item>) =>
      setDraft({ ...draft, item: { ...item, ...value } });
    return (
      <div className="space-y-3 rounded-md border bg-card p-4">
        <select
          aria-label="分类"
          className="rounded-md border bg-card p-2"
          value={item.kind}
          onChange={(e) => update({ kind: e.target.value as MeetingItem["kind"] })}
        >
          {sections.map(([kind, label]) => (
            <option key={kind} value={kind}>
              {label}
            </option>
          ))}
        </select>
        <textarea
          aria-label="事项内容"
          className={area}
          value={item.text}
          onChange={(e) => update({ text: e.target.value })}
        />
        {item.kind === "task" && (
          <div className="grid gap-2 sm:grid-cols-2">
            <label>
              建议负责人
              <Input value={item.owner} onChange={(e) => update({ owner: e.target.value })} />
            </label>
            <label>
              建议截止日期
              <Input value={item.due} onChange={(e) => update({ due: e.target.value })} />
            </label>
          </div>
        )}
        {confirmed && <p className={muted}>保存后将从正式记录移除，需要重新确认。</p>}
        <div className="flex gap-2">
          <Button disabled={save.pending} onClick={() => void save.run(draft)}>
            保存草稿
          </Button>
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => {
              save.reset();
              setDraft(undefined);
            }}
          >
            取消
          </Button>
        </div>
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error}
          </p>
        )}
      </div>
    );
  }
  return (
    <Page
      narrow
      title={meeting.title}
      description={`已确认 ${count} / ${meeting.items.length} 条，Markdown 纪要只包含已确认的内容。`}
      actions={
        <>
          <Button variant="outline" asChild>
            <Link to={paths.meetings}>返回列表</Link>
          </Button>
          <Button disabled={!count || busy} onClick={() => download(meeting)}>
            导出 Markdown
          </Button>
        </>
      }
    >
      <details className="rounded-md border bg-card p-4">
        <summary className="cursor-pointer text-label-lg">查看原文</summary>
        <pre className="mt-3 font-sans text-body-md wrap-anywhere whitespace-pre-wrap">
          {meeting.source}
        </pre>
      </details>
      {!draft && save.error && (
        <p role="alert" className="text-destructive">
          {save.error}
        </p>
      )}
      {sections.map(([kind, label]) => {
        const entries = meeting.items.filter((i) => i.kind === kind);
        return (
          <section key={kind}>
            <header className="flex items-center justify-between border-b pb-2">
              <h2 className="text-headline-md">{label}</h2>
              <Button
                variant="ghost"
                size="sm"
                disabled={busy}
                onClick={() =>
                  start({ action: "add", item: { kind, text: "", owner: "", due: "" } })
                }
              >
                添加
              </Button>
            </header>
            <div className="divide-y">
              {entries.map((i) => (
                <article className="py-3" key={i.id}>
                  {draft?.action === "edit" && draft.id === i.id ? (
                    editor(i.confirmed)
                  ) : (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="min-w-0 flex-1 basis-64 space-y-1">
                        <p className="text-body-md wrap-anywhere whitespace-pre-wrap">{i.text}</p>
                        {kind === "task" && <TaskDetail item={i} />}
                      </div>
                      <div className="flex flex-wrap items-center gap-1">
                        {i.confirmed && <span className="text-label-md text-brand">已确认</span>}
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={busy}
                          onClick={() => start({ action: "edit", id: i.id, item: i })}
                        >
                          修改
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          disabled={busy}
                          onClick={() => {
                            if (window.confirm("删除这条内容？原文仍会保留。"))
                              void save.run({ action: "delete", id: i.id });
                          }}
                        >
                          删除
                        </Button>
                        {!i.confirmed ? (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={busy}
                            onClick={() => void save.run({ action: "confirm", id: i.id })}
                          >
                            确认
                          </Button>
                        ) : (
                          kind === "task" && (
                            <Button
                              size="sm"
                              variant="outline"
                              disabled={busy}
                              onClick={() => void save.run({ action: "toggle", id: i.id })}
                            >
                              {i.done ? "重新打开" : "标记完成"}
                            </Button>
                          )
                        )}
                      </div>
                    </div>
                  )}
                </article>
              ))}
            </div>
            {!entries.length && <p className="py-3 text-body-sm text-muted-foreground">暂无内容</p>}
            {draft?.action === "add" && draft.item.kind === kind && editor(false)}
          </section>
        );
      })}
    </Page>
  );
}
