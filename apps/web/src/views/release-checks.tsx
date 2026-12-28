/** 团队清单按进行中和已结束分组。表单保留打开时的版本，避免后台刷新后覆盖别人的编辑。 */
import {
  releaseChangeSchema,
  releaseTemplate,
  type ReleaseChange,
  type ReleaseCheck,
  type ReleaseItem,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Page, EmptyState, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, FieldHint } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Save = (change: ReleaseChange) => Promise<ReleaseCheck>;
type Prompt =
  | { kind: "create" }
  | { kind: "finish" | "add"; list: ReleaseCheck }
  | { kind: "remove" | "edit"; list: ReleaseCheck; item: ReleaseItem };
const labels = {
  create: "新建清单",
  add: "添加检查项",
  edit: "编辑检查项",
  remove: "删除检查项",
  finish: "结束检查",
};
const time = (at: number) =>
  new Date(at).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function Editor({ prompt, onSave, close }: { prompt: Prompt; onSave: Save; close: () => void }) {
  const item = "item" in prompt ? prompt.item : null;
  const [title, setTitle] = useState(item?.title ?? "");
  const [date, setDate] = useState("");
  const [enabled, setEnabled] = useState(item?.required ?? true);
  const [note, setNote] = useState(item?.note ?? "");
  const create = prompt.kind === "create";
  const remove = prompt.kind === "remove";
  const save = useAction(async () => {
    const fields = { title, required: enabled, note };
    let change: ReleaseChange;
    if (prompt.kind === "create") change = { kind: "create", title, date, template: enabled };
    else {
      const { id, revision } = prompt.list;
      switch (prompt.kind) {
        case "add":
          change = { kind: "add", id, revision, fields };
          break;
        case "finish":
          change = { kind: "finish", id, revision };
          break;
        case "remove":
          change = { kind: "remove", id, revision, itemId: prompt.item.id };
          break;
        case "edit":
          change = { kind: "edit", id, revision, itemId: prompt.item.id, fields };
          break;
      }
    }
    const problem = schemaProblem(releaseChangeSchema, change);
    if (problem) throw new Error(problem);
    await onSave(change);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto" aria-describedby={undefined}>
        <DialogTitle>{labels[prompt.kind]}</DialogTitle>
        <form
          className="grid gap-4 text-body-sm"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
        >
          {prompt.kind === "finish" ? (
            <DialogDescription>
              结束「{prompt.list.title}」后只能回看，无法继续修改。此操作不会执行发布。
            </DialogDescription>
          ) : remove ? (
            <DialogDescription>确定删除「{item?.title}」及其备注和完成记录？</DialogDescription>
          ) : (
            <>
              <label className="grid gap-1.5">
                {create ? "标题" : "检查项名称"}
                <Input
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  placeholder={create ? "例如 miniBot 0.3" : "填写需要确认的事项"}
                />
              </label>
              {create ? (
                <label className="grid gap-1.5">
                  计划发布日期
                  <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
                </label>
              ) : (
                <label className="grid gap-1.5">
                  备注
                  <Textarea value={note} onChange={(e) => setNote(e.target.value)} />
                </label>
              )}
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={enabled}
                  onChange={(e) => setEnabled(e.target.checked)}
                />
                {create ? "使用默认模板" : "必做项"}
              </label>
              {create && enabled && <FieldHint>{releaseTemplate.join("、")}</FieldHint>}
              {item?.checked && title.trim() !== item.title && (
                <FieldHint>改名后需要重新勾选。</FieldHint>
              )}
            </>
          )}
          {save.error && <FieldHint error>{save.error}</FieldHint>}
          <DialogFooter>
            <Button variant="ghost" disabled={save.pending} onClick={close}>
              取消
            </Button>
            <Button
              type="submit"
              disabled={save.pending}
              variant={remove ? "destructive-soft" : "default"}
            >
              {save.pending
                ? "保存中…"
                : remove
                  ? "删除"
                  : create
                    ? "创建"
                    : prompt.kind === "finish"
                      ? "确认结束"
                      : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Checklist({
  list,
  onSave,
  open,
}: {
  list: ReleaseCheck;
  onSave: Save | undefined;
  open: (prompt: Prompt) => void;
}) {
  const { id, revision, items, finishedAt } = list;
  const editable = Boolean(onSave && !finishedAt);
  const done = items.filter((item) => item.checked).length;
  const missing = items.filter((item) => item.required && !item.checked).length;
  const toggle = useAction((item: ReleaseItem) =>
    onSave?.({ kind: "check", id, revision, itemId: item.id, done: !item.checked }),
  );
  return (
    <details open={!finishedAt} className="rounded-xl border bg-card">
      <summary className="cursor-pointer p-4">
        <span className="text-title break-all">{list.title}</span>
        <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-label-md text-muted-foreground">
          <span>计划发布 {list.date}</span>
          <span>
            已完成 {done} / {items.length}
          </span>
          {missing > 0 && <span className="text-destructive">{missing} 项必做未完成</span>}
          {finishedAt && <span className="text-success">{time(finishedAt)} 已结束</span>}
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-muted">
          <div
            className="h-full rounded-full bg-success"
            style={{ width: (done / Math.max(1, items.length)) * 100 + "%" }}
          />
        </div>
      </summary>
      <ul className="divide-y border-t px-4">
        {items.map((item) => (
          <li key={item.id} className="flex flex-wrap items-start gap-2 py-3">
            <div className="min-w-0 flex-1 basis-48">
              <label className="flex items-start gap-2 text-body-md">
                <input
                  type="checkbox"
                  className="mt-1 size-4 shrink-0 accent-success"
                  checked={!!item.checked}
                  disabled={!editable || toggle.pending}
                  onChange={() => void toggle.run(item)}
                />
                <span className="break-all">{item.title}</span>
                <span
                  className={
                    item.required && !item.checked
                      ? "shrink-0 text-label-sm text-destructive"
                      : "shrink-0 text-label-sm text-muted-foreground"
                  }
                >
                  {item.required ? "必做" : "选做"}
                </span>
              </label>
              {item.note && (
                <p className="mt-1 pl-6 text-body-sm break-words whitespace-pre-wrap text-muted-foreground">
                  {item.note}
                </p>
              )}
              {item.checked && (
                <p className="mt-1 pl-6 text-label-sm text-success">
                  {item.checked.name} · {time(item.checked.at)} 完成
                </p>
              )}
            </div>
            {editable && (
              <div>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => open({ kind: "edit", list, item })}
                >
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => open({ kind: "remove", list, item })}
                >
                  删除
                </Button>
              </div>
            )}
          </li>
        ))}
      </ul>
      {toggle.error && (
        <FieldHint className="px-4" error>
          {toggle.error}
        </FieldHint>
      )}
      {editable && (
        <div className="flex flex-wrap justify-between gap-2 border-t p-4">
          <Button variant="outline" onClick={() => open({ kind: "add", list })}>
            添加检查项
          </Button>
          <Button
            disabled={!items.length || done !== items.length || toggle.pending}
            onClick={() => open({ kind: "finish", list })}
          >
            结束检查
          </Button>
        </div>
      )}
    </details>
  );
}

/** 设计稿可省略写入回调，仅预览清单。 */
export function ReleaseChecksView({ lists, onSave }: { lists: ReleaseCheck[]; onSave?: Save }) {
  const [prompt, open] = useState<Prompt | null>(null);
  const active = lists.filter((list) => !list.finishedAt);
  const history = lists.filter((list) => list.finishedAt);
  const render = (list: ReleaseCheck) => (
    <Checklist key={list.id} list={list} onSave={onSave} open={open} />
  );
  return (
    <Page
      narrow
      title="发布检查"
      description="全部检查项完成后，可结束检查并保留记录。"
      actions={onSave && <Button onClick={() => open({ kind: "create" })}>新建清单</Button>}
    >
      {!lists.length && (
        <EmptyState botId={PLACEHOLDER_BOT_ID} title="还没有发布清单">
          从默认模板开始，或自行添加检查项。
        </EmptyState>
      )}
      {active.map(render)}
      {history.length > 0 && (
        <section className="grid gap-3">
          <h2 className="text-title">已结束 · {history.length}</h2>
          {history.map(render)}
        </section>
      )}
      {prompt && onSave && <Editor prompt={prompt} onSave={onSave} close={() => open(null)} />}
    </Page>
  );
}
