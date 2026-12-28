/**
 * 文档阅读界面和宿主之间只交换已确认快照、增量和业务回执。
 * 在线更新沿用同一个视图，切换文档或历史版本时由页面按身份重新挂载。
 */
import { SaveButton } from "#components/save-button.tsx";
import {
  createDocRuntime,
  type Change,
  type DocIntent,
  type DocSnapshot,
  type Receipt,
  type TableReader,
} from "@minibot/doc";
import type { useCanvas } from "#lib/docs/canvas.ts";
import { useCanvasView } from "./canvas.tsx";
import { DocView, type DocViewProps, type DocHighlight } from "@minibot/doc/react";
import "@minibot/doc/style.css";
import type { DocPage } from "@minibot/protocol/api";
import { useLayoutEffect, useState, useRef, type ReactNode } from "react";
import { useComments, type Review } from "./comments.tsx";
import { Link, useSearchParams } from "react-router";
import { componentDriver } from "#lib/docs/driver.ts";
import { useCloseDoc, useNextDocState } from "#lib/docs/history.ts";
import { usePaths } from "#lib/paths.ts";
import { useTheme } from "#lib/theme.ts";
import { zh } from "#lib/text/spacing.ts";
import { Button } from "#components/ui/button.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { Dialog, DialogContent, DialogTitle } from "#components/ui/dialog.tsx";

type ReaderProps = {
  wrapMarkdown?: DocViewProps["wrapMarkdown"];
  renderTaskAction?: ((dataset: string, row: string) => ReactNode) | undefined;
  snapshot: DocSnapshot;
  batch?: Change[] | undefined;
  receipts: Receipt[];
  disabled: string[];
  external?: boolean;
  highlight?: DocHighlight | undefined;
  readTable?: TableReader | undefined;
  onRequest?: ((intent: DocIntent, seq: number) => Promise<Receipt>) | undefined;
};

function makeHost(snapshot: DocSnapshot, handler: ReaderProps["onRequest"]) {
  let target = handler,
    users = 0;
  const runtime = createDocRuntime({ snapshot });
  const view = runtime.createView({
    onRequest: handler
      ? async (intent, signal) => {
          signal.throwIfAborted();
          if (!target) throw new Error("此版本仅供查看");
          return target(intent, runtime.snapshot.seq);
        }
      : undefined,
  });
  return {
    runtime,
    view,
    setHandler: (next: ReaderProps["onRequest"]) => {
      target = next;
    },
    mount() {
      users++;
      return () => {
        users--;
        // 开发模式会立刻重新挂载，等本轮挂载结束后再清理没有读者的实例。
        queueMicrotask(() => {
          if (!users) runtime.dispose();
        });
      };
    },
  };
}
/** 同步已有视图；重复通知不重置当前选项和未提交字段。 */
export function Reader({
  wrapMarkdown,
  snapshot,
  batch,
  receipts,
  disabled,
  external,
  renderTaskAction,
  highlight,
  onRequest,
  readTable,
}: ReaderProps) {
  const theme = useTheme();
  const [host] = useState(() => makeHost(snapshot, onRequest));
  useLayoutEffect(() => host.mount(), [host]);
  useLayoutEffect(() => {
    host.setHandler(onRequest);
    const runtime = host.runtime;
    if (runtime.snapshot.seq === snapshot.seq) return;
    if (batch?.length) runtime.applyChanges(batch);
    if (runtime.snapshot.seq !== snapshot.seq) runtime.reset(snapshot);
  }, [snapshot, batch, host, onRequest]);
  return (
    <DocView
      wrapMarkdown={wrapMarkdown}
      view={host.view}
      renderTaskAction={renderTaskAction}
      highlight={highlight}
      receipts={receipts}
      disabled={disabled}
      driver={external ? undefined : componentDriver}
      readTable={readTable}
      theme={theme === "system" ? undefined : theme}
    />
  );
}

/** 文件中的快照只保留本地交互，不接入业务动作、代码组件或在线更新。 */
export function ArchiveReader({ snapshot }: { snapshot: DocSnapshot }) {
  return (
    <div className="mx-auto flex max-w-page flex-col gap-7 px-5 pt-8 pb-24 md:px-10">
      <h1 className="text-headline-lg wrap-anywhere">{snapshot.title}</h1>
      {snapshot.summary && <p className="text-body-md text-muted-foreground">{snapshot.summary}</p>}
      <Reader snapshot={snapshot} receipts={[]} disabled={[]} external />
    </div>
  );
}

/** 日常阅读保留分享主按钮，独立的历史视图从更多菜单进入。 */
function HistoryMenu({
  open,
  toggle,
  children,
}: {
  open: boolean;
  toggle: (next: boolean) => void;
  children: ReactNode;
}) {
  const trigger = useRef<HTMLButtonElement>(null);
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button ref={trigger} variant="ghost" size="icon" aria-label="更多文档操作">
            …
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent
          align="end"
          onCloseAutoFocus={(event) => {
            if (open) event.preventDefault();
          }}
        >
          <DropdownMenuItem onSelect={() => toggle(true)}>
            <Icon name="clock" />
            历史记录
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={open} onOpenChange={toggle}>
        <DialogContent
          fullScreen
          showCloseButton={false}
          aria-describedby={undefined}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            trigger.current?.focus();
          }}
        >
          <DialogTitle className="sr-only">文档历史记录</DialogTitle>
          {children}
        </DialogContent>
      </Dialog>
    </>
  );
}

function CloseDoc() {
  const close = useCloseDoc();
  return (
    <Button variant="ghost" size="icon" aria-label="关闭文档" title="关闭文档" onClick={close}>
      <Icon name="close" />
    </Button>
  );
}

/** 加载时或文档已被移除时，仍可从原入口退出。 */
export function DocPlaceholder({ children }: { children: ReactNode }) {
  return (
    <div className="mx-auto max-w-page px-5 py-3 md:px-10 md:py-12">
      <div className="flex justify-end">
        <CloseDoc />
      </div>
      {children}
    </div>
  );
}

/** 打开历史时保留当前阅读器，以便返回时恢复原筛选、草稿和阅读位置。 */
export function DocumentView({
  canvas,
  page,
  seq,
  review,
  share,
  history,
  error,
  onRequest,
  readTable,
}: {
  canvas?: ReturnType<typeof useCanvas> | undefined;
  page: DocPage & { batch?: Change[] };
  seq?: number | undefined;
  review?: Review | undefined;
  share?: ReactNode;
  history?: { open: boolean; toggle: (next: boolean) => void; content: ReactNode };
  error?: string | undefined;
  onRequest?: ReaderProps["onRequest"];
  readTable?: TableReader;
}) {
  const paths = usePaths();
  const nextState = useNextDocState();
  const { snapshot, info, publication: published } = page;
  const tools = useCanvasView(snapshot, canvas);
  const comments = useComments(review, page);
  const [search] = useSearchParams();
  const datasetId = search.get("dataset"),
    rowId = search.get("row");
  const container = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    if (datasetId && rowId)
      container.current
        ?.querySelector('.mdoc-repeat[data-kind="tasks"] [data-highlight="row"]')
        ?.scrollIntoView({ block: "center" });
  }, [datasetId, rowId]);

  const updated = new Date(published?.createdAt ?? info.updatedAt);
  return (
    <div className="relative flex h-full">
      <div
        data-search-source
        ref={container}
        data-doc-scroll
        className="@container h-full min-w-0 flex-1 overflow-y-auto"
      >
        <div className="mx-auto flex max-w-page flex-col gap-7 px-5 pb-24 @lg:px-10 @lg:pt-9">
          <header className="z-10 flex items-start justify-between gap-3 bg-background py-3 @max-lg:contents @lg:sticky @lg:top-0 @lg:-mb-3">
            <div className="min-w-0 space-y-2">
              <h1
                className="text-headline-lg wrap-anywhere @lg:line-clamp-2"
                title={snapshot.title}
              >
                {snapshot.title}
              </h1>
              <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1 text-label-md text-muted-foreground">
                <span>{zh`${published?.botName ?? info.botName}交付`}</span>
                <time dateTime={updated.toISOString()}>
                  {updated.toLocaleString("zh-CN", {
                    month: "long",
                    day: "numeric",
                    hour: "2-digit",
                    minute: "2-digit",
                  })}
                </time>
                {seq ? (
                  <>
                    <span>留档版本 · 第 {seq} 版</span>
                    <Link
                      className="text-brand hover:underline"
                      to={paths.doc(info.id)}
                      state={nextState}
                    >
                      查看在线文档
                    </Link>
                  </>
                ) : (
                  !info.maintainer && <span>等待指定维护者</span>
                )}
              </div>
            </div>
            <div className="flex shrink-0 items-center justify-end gap-1 @max-lg:sticky @max-lg:top-0 @max-lg:z-10 @max-lg:order-first @max-lg:-mb-6 @max-lg:bg-background @max-lg:py-2">
              {tools.trigger}
              <SaveButton target={{ kind: "doc", id: info.id, seq }} />
              {comments.toggle}
              {share}
              {history && (
                <HistoryMenu open={history.open} toggle={history.toggle}>
                  {history.content}
                </HistoryMenu>
              )}
              <CloseDoc />
            </div>
          </header>
          {error && (
            <p role="alert" className="text-body-sm text-destructive">
              {error}
            </p>
          )}
          {snapshot.summary && (
            <p className="text-body-md text-muted-foreground">{snapshot.summary}</p>
          )}
          {tools.toolbar}
          <div className="relative" ref={comments.root}>
            <Reader
              wrapMarkdown={tools.wrap}
              highlight={datasetId && rowId ? { nodes: [], datasetId, rowId } : undefined}
              renderTaskAction={(dataset, row) => (
                <SaveButton target={{ kind: "task", id: info.id, seq, dataset, row }} />
              )}
              snapshot={snapshot}
              batch={page.batch}
              receipts={page.receipts}
              disabled={page.disabled}
              readTable={readTable}
              onRequest={seq ? undefined : onRequest}
            />
            {comments.markers}
          </div>
        </div>
      </div>
      {comments.panel}
    </div>
  );
}
