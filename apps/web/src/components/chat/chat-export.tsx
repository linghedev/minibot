/** 对话导出只在弹窗里筛选。复制和下载共用预览里的 Markdown 原文。 */
import { type ReactNode, useState, useMemo } from "react";
import type { Message } from "@minibot/protocol/api";
import { writeClipboard } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogFooter,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { useAction } from "#lib/use-action.ts";
import { chatMarkdown, exportEntries, inRange } from "./chat-export.logic.ts";

/** 子组件只在打开时挂载，重新打开时从全部消息开始。 */
export function ChatExportDialog({ title, children }: { title: string; children: ReactNode }) {
  return (
    <Dialog>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm">
          <Icon name="download" />
          导出
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-2xl overflow-y-auto max-sm:p-4">
        <DialogHeader>
          <DialogTitle>导出对话</DialogTitle>
          <DialogDescription className="truncate">{title} · Markdown</DialogDescription>
        </DialogHeader>
        {children}
      </DialogContent>
    </Dialog>
  );
}

function download(title: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: "text/markdown;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = title.replace(/[\\/:*?"<>|]/g, "_") + ".md";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

const scopes = ["全部消息", "时间范围", "勾选消息"] as const;

/** 消息须按从早到晚传入；勾选顺序不影响导出顺序。 */
export function ExportPreview({
  title,
  messages,
  dir,
}: {
  title: string;
  messages: readonly Message[];
  dir: Parameters<typeof exportEntries>[1];
}) {
  const entries = useMemo(() => exportEntries(messages, dir), [messages, dir]);
  const [scope, setScope] = useState<(typeof scopes)[number]>("全部消息");
  const [selected, setSelected] = useState(new Set<string>());
  const [start, setStart] = useState("");
  const [end, setEnd] = useState("");
  const [editing, setEditing] = useState(false);
  const picking = scope === "勾选消息" && editing;
  const invalid = scope === "时间范围" && start && end && start > end;
  const chosen =
    scope === "全部消息"
      ? entries
      : entries.filter((e) => (scope === "勾选消息" ? selected.has(e.id) : inRange(e, start, end)));
  const markdown = picking ? "" : chatMarkdown(title, chosen);
  const copy = useAction(async () => {
    if (!(await writeClipboard(markdown).catch(() => false)))
      throw new Error("复制失败，请手动选择预览中的文字。");
  });
  if (!entries.length)
    return <p className="py-12 text-center text-body-sm text-muted-foreground">暂无可导出的消息</p>;
  return (
    <>
      <div
        role="group"
        aria-label="导出范围"
        className="flex w-fit max-w-full rounded-full bg-muted p-1"
      >
        {scopes.map((s) => (
          <Button
            key={s}
            size="sm"
            className="max-sm:px-2"
            variant={s === scope ? "outline" : "ghost"}
            aria-pressed={s === scope}
            onClick={() => {
              setScope(s);
              setEditing(s === "勾选消息");
              copy.reset();
            }}
          >
            {s}
          </Button>
        ))}
      </div>
      {scope === "时间范围" && (
        <div className="grid gap-2 text-label-md sm:grid-cols-2">
          <label className="grid min-w-0 gap-1">
            开始时间
            <Input
              type="datetime-local"
              value={start}
              onChange={(e) => {
                setStart(e.target.value);
                copy.reset();
              }}
            />
          </label>
          <label className="grid min-w-0 gap-1">
            结束时间
            <Input
              type="datetime-local"
              value={end}
              onChange={(e) => {
                setEnd(e.target.value);
                copy.reset();
              }}
            />
          </label>
        </div>
      )}
      <div className="flex items-center justify-between text-label-md text-muted-foreground">
        <span aria-live="polite">
          {picking ? "已选" : "Markdown 预览 ·"} {chosen.length} 条消息
        </span>
        {scope === "勾选消息" && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => {
              if (picking)
                setSelected(selected.size ? new Set() : new Set(entries.map((e) => e.id)));
              else setEditing(true);
              copy.reset();
            }}
          >
            {picking ? (selected.size ? "清空选择" : "全选") : "修改选择"}
          </Button>
        )}
      </div>
      {picking ? (
        <div className="h-[42dvh] divide-y overflow-y-auto rounded-md border">
          {entries.map((e) => (
            <label
              key={e.id}
              className="flex cursor-pointer items-start gap-3 p-3 hover:bg-accent has-checked:bg-selected"
            >
              <input
                className="mt-1 size-4 shrink-0 accent-brand"
                type="checkbox"
                checked={selected.has(e.id)}
                onChange={(event) => {
                  const next = new Set(selected);
                  if (event.target.checked) next.add(e.id);
                  else next.delete(e.id);
                  setSelected(next);
                }}
              />
              <span className="min-w-0 text-body-sm wrap-anywhere">
                <span className="block text-label-sm text-muted-foreground">
                  {e.speaker} · {e.time}
                </span>
                <span className="line-clamp-3 whitespace-pre-wrap">{e.body}</span>
              </span>
            </label>
          ))}
        </div>
      ) : (
        <div className="h-[42dvh] overflow-auto rounded-md border bg-muted p-4 text-body-sm">
          {markdown ? (
            <pre key={scope} className="font-mono wrap-anywhere whitespace-pre-wrap">
              {markdown}
            </pre>
          ) : (
            <p role="status" className="grid h-full place-items-center text-muted-foreground">
              {invalid ? "结束时间不能早于开始时间" : "这段时间没有可导出的消息"}
            </p>
          )}
        </div>
      )}
      {copy.error && (
        <p role="alert" className="text-body-sm text-destructive">
          {copy.error}
        </p>
      )}
      <DialogFooter>
        {picking ? (
          <Button disabled={!selected.size} onClick={() => setEditing(false)}>
            预览所选消息
          </Button>
        ) : (
          <>
            <Button
              variant="outline"
              disabled={!markdown || copy.pending}
              onClick={() => void copy.run()}
            >
              <Icon name="copy" />
              {copy.pending ? "正在复制…" : copy.done ? "已复制" : "复制全文"}
            </Button>
            <Button disabled={!markdown} onClick={() => download(title, markdown)}>
              <Icon name="download" />
              下载 .md
            </Button>
          </>
        )}
      </DialogFooter>
    </>
  );
}
