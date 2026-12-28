/** 团队回顾的列表、分栏和整理表单。弹窗保留打开时的版本，避免确认未读的新内容。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  newRetroSchema,
  retroChangeSchema,
  retroKinds,
  retroStates,
  type Member,
  type NewRetro,
  type Retro,
  type RetroChange,
  type RetroEntry,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Page, EmptyState } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectValue,
  SelectItem,
} from "#components/ui/select.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { kinds, retroMarkdown } from "./retros.logic.ts";

function period(row: Retro) {
  return row.start + " 至 " + row.end + " · 主持人 " + row.hostName;
}

/** 进行中的回顾优先显示，已确认的回顾可从历史再次打开。 */
export function RetroList({
  rows,
  create,
}: {
  rows: Retro[];
  create: (body: NewRetro) => Promise<void>;
}) {
  const paths = usePaths();
  const [open, setOpen] = useState(false);
  const action = useAction(async (data: FormData) => {
    const body = {
      title: String(data.get("title")),
      start: String(data.get("start")),
      end: String(data.get("end")),
    };
    const error = schemaProblem(newRetroSchema, body);
    if (error) throw new Error(error);
    await create(body);
    setOpen(false);
  });
  return (
    <Page
      narrow
      title="回顾"
      actions={
        <Button
          onClick={() => {
            action.reset();
            setOpen(true);
          }}
        >
          <Icon name="plus" />
          发起回顾
        </Button>
      }
    >
      {!rows.length && (
        <EmptyState botId="retros" title="还没有回顾">
          发起一次回顾，邀请团队写下做得好的、要改进的和下一步行动。
        </EmptyState>
      )}
      {[false, true].map((published) => {
        const group = rows.filter((r) => r.published === published);
        return (
          group.length > 0 && (
            <section key={String(published)} className="space-y-3">
              <h2 className="text-title">
                {published ? "历史回顾" : "收集中"}{" "}
                <span className="text-muted-foreground">{group.length}</span>
              </h2>
              <div className="divide-y rounded-xl border bg-card">
                {group.map((row) => (
                  <Link
                    key={row.id}
                    to={paths.retro(row.id)}
                    className="flex flex-wrap items-center justify-between gap-3 px-5 py-4 hover:bg-accent"
                  >
                    <div className="min-w-0 space-y-1 wrap-anywhere">
                      <h3 className="text-body-md font-medium">{row.title}</h3>
                      <p className="text-body-sm text-muted-foreground">{period(row)}</p>
                    </div>
                    <span className="text-label-md text-muted-foreground">
                      {row.entries.length} 条 ·{" "}
                      {row.entries.filter((e) => e.kind === "action").length} 项行动
                    </span>
                  </Link>
                ))}
              </div>
            </section>
          )
        );
      })}
      <Dialog open={open} onOpenChange={setOpen}>
        <DialogContent>
          <DialogTitle>发起回顾</DialogTitle>
          <DialogDescription>你将主持这次回顾，所有团队成员都能提交内容。</DialogDescription>
          <form
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(new FormData(e.currentTarget));
            }}
          >
            <Label>
              回顾标题
              <Input name="title" placeholder="例如，十二月第二轮迭代" />
            </Label>
            <div className="grid gap-3 sm:grid-cols-2">
              <Label>
                开始日期
                <Input type="date" name="start" />
              </Label>
              <Label>
                结束日期
                <Input type="date" name="end" />
              </Label>
            </div>
            {action.error && <FieldHint error>{action.error}</FieldHint>}
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "正在发起" : "发起回顾"}
            </Button>
          </form>
        </DialogContent>
      </Dialog>
    </Page>
  );
}

type Kind = RetroEntry["kind"];
type Change = (body: RetroChange) => Promise<void>;
type Editor = { row: Retro; kind: Kind; entry?: RetroEntry } | { row: Retro; confirm: true };

function Choice({
  label,
  value,
  options,
  set,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  set: (v: string) => void;
}) {
  return (
    <div className="min-w-0 space-y-1">
      <Label>{label}</Label>
      <Select value={value} onValueChange={set}>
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
    </div>
  );
}

function EntryDialog({
  editor,
  members,
  change,
  close,
}: {
  editor: Editor;
  members: Member[];
  change: Change;
  close: () => void;
}) {
  const { row } = editor;
  const entry = "entry" in editor ? editor.entry : undefined;
  const confirm = "confirm" in editor;
  const [kind, setKind] = useState<Kind>("kind" in editor ? editor.kind : "good");
  const [text, setText] = useState(entry?.text ?? "");
  const [anonymous, setAnonymous] = useState(false);
  const [owner, setOwner] = useState(entry?.owner?.id ?? "none");
  const [status, setStatus] = useState(entry?.status ?? "todo");
  const [merge, setMerge] = useState("none");
  const candidates = row.entries.filter((e) => e.kind === entry?.kind && e.id !== entry?.id);
  const other = candidates.find((e) => e.id === merge);
  const action = useAction(async () => {
    const body: RetroChange = confirm
      ? { op: "publish", version: row.version }
      : entry
        ? {
            op: "edit",
            version: row.version,
            id: entry.id,
            kind,
            text,
            status,
            ownerId: owner === "none" ? null : owner,
            mergeId: other?.id ?? null,
          }
        : { op: "add", kind, text, anonymous };
    const problem = schemaProblem(retroChangeSchema, body);
    if (problem) throw new Error(problem);
    await change(body);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{confirm ? "保存为正式回顾？" : entry ? "整理条目" : "添加条目"}</DialogTitle>
        <DialogDescription>
          {confirm
            ? "确认后将停止收集，内容、负责人和状态都不能再修改。团队成员可在历史回顾中查看和导出。"
            : entry
              ? "可以修改内容、调整分类或合并同类条目。"
              : "团队成员都能看到你提交的内容。"}
        </DialogDescription>
        {!confirm && (
          <>
            <Choice
              label="分类"
              value={kind}
              set={(v) => setKind(v as Kind)}
              options={retroKinds}
            />
            {entry && candidates.length > 0 && (
              <Choice
                label="合并重复条目"
                value={merge}
                set={setMerge}
                options={{
                  none: "不合并",
                  ...Object.fromEntries(
                    candidates.map((e, i) => [e.id, i + 1 + ". " + e.text.slice(0, 28)]),
                  ),
                }}
              />
            )}
            {other && (
              <div className="space-y-2 rounded-md bg-muted p-3 text-body-sm wrap-anywhere">
                <p className="whitespace-pre-wrap">{other.text}</p>
                {other.kind === "action" && (
                  <p>
                    {other.owner?.name ?? "未指定负责人"} · {retroStates[other.status]}
                  </p>
                )}
                <FieldHint>合并后只保留下方填写的内容和分配结果。含匿名提交时整条匿名。</FieldHint>
              </div>
            )}
            <Label>
              {other ? "合并后的内容" : "内容"}
              <Textarea value={text} onChange={(e) => setText(e.target.value)} />
            </Label>
            {!entry && (
              <Label className="flex items-center gap-2">
                <Switch checked={anonymous} onCheckedChange={setAnonymous} aria-label="匿名提交" />
                匿名提交
              </Label>
            )}
            {entry && kind === "action" && (
              <div className="grid grid-cols-2 gap-3">
                <Choice
                  label="负责人"
                  value={owner}
                  set={setOwner}
                  options={{
                    none: "未指定",
                    ...Object.fromEntries(members.map((m) => [m.id, m.name])),
                  }}
                />
                <Choice
                  label="状态"
                  value={status}
                  set={(v) => setStatus(v as RetroEntry["status"])}
                  options={retroStates}
                />
              </div>
            )}
          </>
        )}
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
          <Button disabled={action.pending} onClick={() => void action.run()}>
            {action.pending
              ? "正在保存"
              : confirm
                ? "确认保存"
                : other
                  ? "确认合并"
                  : entry
                    ? "保存"
                    : "提交"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function download(row: Retro) {
  const a = document.createElement("a");
  a.href = URL.createObjectURL(
    new Blob([retroMarkdown(row)], { type: "text/markdown;charset=utf-8" }),
  );
  a.download = row.title + ".md";
  a.click();
  setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/** 正式回顾只读，整理和确认仅向主持人开放。 */
export function RetroBoard({
  row,
  members,
  me,
  change,
}: {
  row: Retro;
  members: Member[];
  me: string;
  change: Change;
}) {
  const [editor, setEditor] = useState<Editor>();
  const paths = usePaths();
  const host = me === row.hostId && !row.published;
  return (
    <Page
      title="回顾"
      actions={
        <>
          <Button asChild variant="outline">
            <Link to={paths.retros}>全部回顾</Link>
          </Button>
          {row.published ? (
            <Button onClick={() => download(row)}>
              <Icon name="download" />
              导出 Markdown
            </Button>
          ) : (
            host && (
              <Button
                disabled={!row.entries.length}
                onClick={() => setEditor({ row, confirm: true })}
              >
                保存为正式回顾
              </Button>
            )
          )}
        </>
      }
    >
      <div className="space-y-2 wrap-anywhere">
        <div className="flex flex-wrap items-center gap-2">
          <h2 className="text-title font-semibold">{row.title}</h2>
          <span className="rounded-full bg-muted px-2 py-1 text-label-sm">
            {row.published ? "正式回顾" : "收集中"}
          </span>
        </div>
        <p className="text-body-sm text-muted-foreground">{period(row)}</p>
      </div>
      <div className="grid items-start gap-4 lg:grid-cols-3">
        {kinds.map((kind) => {
          const entries = row.entries.filter((e) => e.kind === kind);
          return (
            <section key={kind} className="min-w-0 space-y-3 rounded-xl bg-muted p-3">
              <div className="flex items-center gap-2 px-1 py-1">
                <span
                  className={
                    "size-2 rounded-full " +
                    { good: "bg-success", improve: "bg-attention", action: "bg-brand" }[kind]
                  }
                />
                <h3 className="text-body-md font-medium">{retroKinds[kind]}</h3>
                <span className="text-label-md text-muted-foreground">{entries.length}</span>
              </div>
              {entries.map((e) => (
                <article
                  key={e.id}
                  className="space-y-3 rounded-lg border bg-card p-4 text-body-sm wrap-anywhere"
                >
                  <p className="whitespace-pre-wrap">{e.text}</p>
                  {kind === "action" && (
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded-md bg-brand-container px-2 py-1 text-label-sm text-brand">
                        {retroStates[e.status]}
                      </span>
                      {e.owner ? <span>负责人 {e.owner.name}</span> : "未指定负责人"}
                    </div>
                  )}
                  <div className="flex items-center justify-between gap-1 text-label-sm text-muted-foreground">
                    <span>
                      {e.author ?? "匿名"}
                      {e.count > 1 && ` · 合并 ${e.count} 条`}
                    </span>
                    {host && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setEditor({ row, kind, entry: e })}
                      >
                        整理
                      </Button>
                    )}
                  </div>
                </article>
              ))}
              {!row.published ? (
                <Button variant="ghost" size="sm" onClick={() => setEditor({ row, kind })}>
                  <Icon name="plus" />
                  {{ good: "记录亮点", improve: "提出改进", action: "添加行动项" }[kind]}
                </Button>
              ) : (
                !entries.length && <FieldHint>暂无</FieldHint>
              )}
              {kind === "action" && <FieldHint>行动项保留在本次回顾中，不会另建待办。</FieldHint>}
            </section>
          );
        })}
      </div>
      {editor && (
        <EntryDialog
          editor={editor}
          members={members}
          change={change}
          close={() => setEditor(undefined)}
        />
      )}
    </Page>
  );
}
