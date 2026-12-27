/**
 * 团队历史记录使用独立的只读视图。侧栏只显示署名和时间，选中后才取对应版本。
 * 还原前冻结操作目标和用户看到的在线序号，避免误用确认期间刚刷新的版本。
 */
import type { ApiBody, DocRevision, RevisionInfo } from "@minibot/protocol/api";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { Sheet, SheetContent } from "#components/ui/sheet.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { useAction } from "#lib/use-action.ts";
import { randomId } from "#lib/id.ts";
import { usePaths } from "#lib/paths.ts";
import { useNextDocState } from "#lib/docs/history.ts";
import { cn } from "#lib/utils.ts";
import { Reader } from "./reader.tsx";
import { revisionEdits, revisionGroups, type RevisionEdit } from "./history.logic.ts";

type Restore = ApiBody<"POST /api/docs/:id/restore">;
type HistoryProps = {
  docId: string;
  items: RevisionInfo[];
  extra?: RevisionInfo | undefined;
  latest: number;
  selected: number;
  revision: DocRevision | undefined;
  error?: string | undefined;
  onRetry: () => void;
  onReturn: () => void;
  onSelect: (seq: number) => void;
  onRestore: (input: Restore) => Promise<number>;
  more?: { pending: boolean; error: string | undefined; load: () => void } | undefined;
};

const month = new Intl.DateTimeFormat("zh-CN", { year: "numeric", month: "long" });
const time = new Intl.DateTimeFormat("zh-CN", {
  month: "long",
  day: "numeric",
  hour: "2-digit",
  minute: "2-digit",
  second: "2-digit",
  hourCycle: "h23",
});

function Timeline({ items, extra, latest, selected, onSelect, more, docId }: HistoryProps) {
  const paths = usePaths();
  const nextState = useNextDocState();
  const active = useRef<HTMLButtonElement>(null);
  const groups = revisionGroups(items);
  if (extra) groups.unshift([extra]);
  const [unfolded, toggle] = useState<Set<number>>(() => new Set());
  const focused = extra ?? items.find((item) => item.seq === selected);
  useLayoutEffect(() => {
    if (active.current?.dataset.seq === String(focused?.seq))
      active.current.scrollIntoView({ block: "nearest" });
  }, [focused]);
  return (
    <div className="min-h-0 grow overflow-y-auto overscroll-contain">
      {groups.map((entries, index) => {
        const first = entries[0]!;
        const group = month.format(first.createdAt);
        const previous = groups[index - 1]?.[0];
        const expanded = unfolded.has(first.seq);
        const current = entries.find((entry) => entry.seq === selected);
        const item = expanded ? first : (current ?? first);
        const chosen = item.seq === selected;
        const multiple = entries.length > 1;
        return (
          <div key={first.seq}>
            {(!previous || previous === extra || month.format(previous.createdAt) !== group) && (
              <h3 className="bg-muted px-5 py-2 text-label-md text-muted-foreground">
                {item === extra && "正在查看 · "}
                {group}
              </h3>
            )}
            <div
              className={cn(
                "border-l-3",
                chosen ? "border-brand bg-brand-container" : "border-transparent",
              )}
            >
              <div className="flex items-center pr-3">
                <button
                  type="button"
                  ref={chosen ? active : undefined}
                  data-seq={item.seq}
                  className={cn(
                    "flex min-w-0 grow cursor-pointer flex-col gap-1.5 py-3.5 pr-2 pl-5 text-left",
                    !chosen && "hover:bg-accent",
                  )}
                  aria-current={chosen ? "true" : undefined}
                  onClick={() => onSelect(item.seq)}
                >
                  <time
                    dateTime={new Date(item.createdAt).toISOString()}
                    className={cn("text-label-lg tabular-nums", chosen && "text-brand")}
                  >
                    {time.format(item.createdAt)}
                  </time>
                  <span className="flex w-full min-w-0 items-center gap-2 text-label-md text-muted-foreground">
                    <span
                      className={cn(
                        "size-1.5 shrink-0 rounded-full",
                        chosen ? "bg-brand" : "bg-faint-foreground",
                      )}
                    />
                    <span className="truncate">{item.author}</span>
                    <span className="ml-auto shrink-0 text-label-sm">
                      {item.seq === latest
                        ? "当前版本"
                        : item.seq === 1
                          ? "创建文档"
                          : item.published
                            ? "已留档"
                            : multiple
                              ? "第 " + item.seq + " 版"
                              : ""}
                    </span>
                  </span>
                  {item.note && (
                    <span className="line-clamp-2 text-body-sm wrap-anywhere">{item.note}</span>
                  )}
                </button>
                {multiple && (
                  <Button
                    size="sm"
                    variant="ghost"
                    aria-label={(expanded ? "收起" : "展开") + entries.length + " 条修改"}
                    aria-expanded={expanded}
                    onClick={() =>
                      toggle((old) => {
                        const next = new Set(old);
                        if (expanded) next.delete(first.seq);
                        else next.add(first.seq);
                        return next;
                      })
                    }
                  >
                    {entries.length} 条
                    <Icon name="chevron-right" className={expanded ? "rotate-90" : ""} />
                  </Button>
                )}
              </div>
              {chosen && item.published && (
                <Link
                  className="block px-5 pb-3 text-label-md text-brand hover:underline"
                  to={paths.doc(docId, item.seq)}
                  state={nextState}
                >
                  查看留档版本
                </Link>
              )}
            </div>
            {expanded &&
              entries.slice(1).map((entry) => {
                const isActive = selected === entry.seq;
                return (
                  <button
                    key={entry.seq}
                    type="button"
                    data-seq={entry.seq}
                    ref={isActive ? active : undefined}
                    aria-current={isActive ? "true" : undefined}
                    className={cn(
                      "flex w-full cursor-pointer items-center justify-between gap-3 border-l-3 py-2.5 pr-5 pl-9 text-left text-label-md tabular-nums",
                      isActive
                        ? "border-brand bg-brand-container text-brand"
                        : "border-transparent text-muted-foreground hover:bg-accent",
                    )}
                    onClick={() => onSelect(entry.seq)}
                  >
                    <time dateTime={new Date(entry.createdAt).toISOString()}>
                      {time.format(entry.createdAt)}
                    </time>
                    <span>第 {entry.seq} 版</span>
                  </button>
                );
              })}
          </div>
        );
      })}
      {more && (
        <div className="p-3 text-center">
          {more.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {more.error}
            </p>
          )}
          <Button variant="ghost" disabled={more.pending} onClick={more.load}>
            {more.pending ? "正在加载" : more.error ? "重试" : "更早的记录"}
          </Button>
        </div>
      )}
    </div>
  );
}

function Compare({ edit }: { edit: RevisionEdit }) {
  return (
    <div
      role="status"
      className="max-h-32 shrink-0 overflow-y-auto border-b bg-muted px-5 py-2.5 text-body-sm wrap-anywhere md:px-7"
    >
      <span className="mr-3 font-medium">{edit.label}</span>
      {edit.before !== undefined && <del className="text-muted-foreground">{edit.before}</del>}
      {edit.before !== undefined && edit.after !== undefined && (
        <span className="mx-2 text-muted-foreground" aria-hidden="true">
          →
        </span>
      )}
      {edit.after !== undefined && <ins className="text-brand no-underline">{edit.after}</ins>}
    </div>
  );
}

function Preview({ revision, edit }: { revision: DocRevision; edit: RevisionEdit | undefined }) {
  const ref = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const container = ref.current;
    if (!container || !edit) return;
    const focus =
      container.querySelector('[data-highlight="field"],.mdoc-item[data-highlight="row"]') ??
      container.querySelector('[data-highlight="row"],[data-highlight="vertex"]') ??
      container.querySelector('[data-highlight="node"]');
    if (!focus) container.scrollTop = 0;
    else focus.scrollIntoView({ block: "nearest", inline: "nearest" });
  }, [edit]);
  const { snapshot, disabled } = revision;
  return (
    <div ref={ref} className="min-h-0 grow scroll-py-8 overflow-auto overscroll-contain">
      <div className="mx-auto flex max-w-page flex-col gap-7 px-5 pt-8 pb-24 md:px-10 md:pt-12">
        <h1
          className={cn(
            "text-headline-lg wrap-anywhere",
            edit?.header === "title" && "bg-brand-container text-brand",
          )}
        >
          {snapshot.title}
        </h1>
        {snapshot.summary && (
          <p
            className={cn(
              "text-body-md text-muted-foreground",
              edit?.header === "summary" && "bg-brand-container text-brand",
            )}
          >
            {snapshot.summary}
          </p>
        )}
        <Reader snapshot={snapshot} disabled={disabled} receipts={[]} highlight={edit?.highlight} />
      </div>
    </div>
  );
}

function RestoreDialog({
  entry,
  latest,
  onRestore,
  onClose,
}: {
  entry: RevisionInfo;
  latest: number;
  onRestore: HistoryProps["onRestore"];
  onClose: () => void;
}) {
  const [base] = useState(latest);
  const [input, set] = useState<Restore>(() => ({
    seq: entry.seq,
    expectedSeq: base,
    scope: "all",
    idempotencyKey: randomId(),
  }));
  const restore = useAction(async () => {
    await onRestore(input);
    onClose();
  });
  const scopes = [
    ["all", "正文和本地数据"],
    ["structure", "仅正文、布局和交互规则，保留最新数据"],
    ["data", "仅本地数据，保留当前设计"],
  ] as const;
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !restore.pending) onClose();
      }}
    >
      <DialogContent showCloseButton={!restore.pending}>
        <DialogHeader>
          <DialogTitle>还原此历史记录</DialogTitle>
          <DialogDescription>
            还原到 {time.format(entry.createdAt)}{" "}
            的内容。还原会生成一条新记录，其他历史仍会保留。共享数据和已执行的操作不受影响。
          </DialogDescription>
        </DialogHeader>
        <fieldset className="space-y-3" disabled={restore.pending}>
          <legend className="mb-2 text-label-lg">还原范围</legend>
          {scopes.map(([scope, label]) => (
            <label key={scope} className="flex cursor-pointer items-start gap-2 text-body-md">
              <input
                type="radio"
                name="scope"
                value={scope}
                className="mt-1 accent-brand"
                checked={input.scope === scope}
                onChange={() => {
                  restore.reset();
                  set({ ...input, scope, idempotencyKey: randomId() });
                }}
              />
              {label}
            </label>
          ))}
        </fieldset>
        {base !== latest && !restore.pending ? (
          <p role="alert" className="text-body-sm text-destructive">
            在线文档刚刚更新，请关闭后重新核对。
          </p>
        ) : (
          restore.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {restore.error}
            </p>
          )
        )}
        <DialogFooter>
          <Button variant="outline" disabled={restore.pending} onClick={onClose}>
            取消
          </Button>
          <Button disabled={restore.pending || base !== latest} onClick={() => void restore.run()}>
            {restore.pending ? "正在还原" : "确认还原"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 预览的版本固定到所选时间。其他人继续修改文档时，只更新右侧列表和当前版本标记。 */
export function HistoryView(props: HistoryProps) {
  const { selected, items, latest, revision, onReturn, onSelect, error, onRetry } = props;
  const [show, mark] = useState(true);
  const [sidebar, expand] = useState(false);
  const [index, choose] = useState(0);
  const [confirm, ask] = useState<RevisionInfo>();
  const [restored, note] = useState<number>();
  const edits = useMemo(() => (revision ? revisionEdits(revision) : []), [revision]);
  const item = items.find((i) => i.seq === selected) ?? props.extra;
  const position = Math.min(index, Math.max(0, edits.length - 1));
  const active = show ? edits[position] : undefined;
  const timeline = (
    <Timeline
      {...props}
      onSelect={(seq) => {
        choose(0);
        expand(false);
        onSelect(seq);
      }}
    />
  );
  const toggle = (
    <label className="flex cursor-pointer items-center justify-between gap-3 text-label-md">
      显示更改
      <Switch checked={show} onCheckedChange={mark} />
    </label>
  );
  return (
    <div className="flex h-full min-h-0">
      <main className="flex min-h-0 min-w-0 grow flex-col">
        <header className="flex min-h-14 shrink-0 flex-wrap items-center justify-between gap-2 border-b px-3 py-2 lg:px-5">
          <Button variant="ghost" size="sm" onClick={onReturn}>
            <Icon name="chevron-right" className="rotate-180" />
            返回文档
          </Button>
          <Button
            variant="outline"
            size="sm"
            disabled={!revision || !item || selected === latest}
            onClick={() => ask(item)}
          >
            还原此历史记录
          </Button>
          <div className="lg:hidden">
            <Button variant="ghost" size="sm" onClick={() => expand(true)}>
              <Icon name="clock" />
              历史记录
            </Button>
          </div>
          <div className="flex items-center justify-end gap-2 max-lg:w-full">
            {restored === selected && (
              <span role="status" className="mr-auto text-label-md text-success">
                已还原
              </span>
            )}
            <span className="mr-1 text-label-md text-muted-foreground tabular-nums">
              {revision && selected === 1
                ? "初始版本"
                : show && edits.length
                  ? `编辑记录 ${position + 1}/${edits.length}`
                  : item
                    ? time.format(item.createdAt)
                    : "历史记录"}
            </span>
            {show && edits.length > 0 && (
              <>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={position === 0}
                  onClick={() => choose(position - 1)}
                >
                  上一项
                </Button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={position === edits.length - 1}
                  onClick={() => choose(position + 1)}
                >
                  下一项
                </Button>
              </>
            )}
          </div>
        </header>
        {error ? (
          <LoadError what="历史记录" error={error} onRetry={onRetry} />
        ) : revision ? (
          <>
            {active && <Compare key={"change-" + selected + "-" + position} edit={active} />}
            <Preview
              key={selected + "-" + (show ? position : "off")}
              revision={revision}
              edit={active}
            />
          </>
        ) : (
          <Loading label="正在读取历史记录" />
        )}
      </main>
      <aside
        aria-label="历史记录"
        className="flex w-72 shrink-0 flex-col border-l bg-card max-lg:hidden"
      >
        <h2 className="flex h-14 shrink-0 items-center border-b px-5 text-headline-md">历史记录</h2>
        {timeline}
        <div className="border-t px-5 py-4">{toggle}</div>
      </aside>
      <Sheet open={sidebar} onOpenChange={expand}>
        <SheetContent title="历史记录" side="right">
          <div className="flex h-14 shrink-0 items-center justify-between border-b px-5">
            <h2 className="text-headline-md">历史记录</h2>
            <Button
              variant="ghost"
              size="icon"
              aria-label="收起历史记录"
              onClick={() => expand(false)}
            >
              <Icon name="close" />
            </Button>
          </div>
          {timeline}
          <div className="border-t px-5 py-4">{toggle}</div>
        </SheetContent>
      </Sheet>
      {confirm && (
        <RestoreDialog
          entry={confirm}
          latest={latest}
          onClose={() => ask(undefined)}
          onRestore={async (input) => {
            const seq = await props.onRestore(input);
            choose(0);
            note(seq);
            onSelect(seq);
            return seq;
          }}
        />
      )}
    </div>
  );
}
