/** 在阅读器外保留草稿和原始版本，远端刷新不能替换未保存的文字。 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { DocSnapshot } from "@minibot/doc";
import type { ApiBody, ApiResponse } from "@minibot/protocol/api";
import { ApiFailure } from "#lib/errors.ts";
import { randomId } from "#lib/id.ts";
import { useAction } from "#lib/use-action.ts";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogTitle } from "#components/ui/dialog.tsx";
import { Input } from "#components/ui/input.tsx";

type Save = ApiBody<"POST /api/docs/:id/canvas">;

/** 页面负责心跳和写入。保存失败仍保留正文，直到用户主动关闭编辑框。 */
export type Canvas = ApiResponse<"POST /api/docs/:id/presence"> & {
  bots: { id: string; name: string }[];
  offline: boolean;
  botError?: string | undefined;
  editing: (nodeId: string | null, text: string, offset: number) => void;
  save: (body: Save) => Promise<void>;
  suggest: (body: ApiBody<"POST /api/docs/:id/suggest">, signal: AbortSignal) => Promise<string>;
};
type Draft = { id: string | null; text: string; version: number; start: number; end: number };
const sample =
  "| 项目 | 已完成 | 计划 |\n| --- | ---: | ---: |\n| 设计 | 8 | 10 |\n| 开发 | 12 | 18 |\n| 测试 | 3 | 9 |";

/** 仅当渲染文字能唯一对应源码时自动选中，重复文字由成员在编辑框里定位。 */
export function useCanvasView(doc: DocSnapshot, canvas: Canvas | undefined) {
  const [active, toggle] = useState(false);
  const [draft, set] = useState<Draft>();
  function edit(next?: Draft) {
    set(next);
    canvas?.editing(next?.id ?? null, next?.text ?? "", next?.start ?? 0);
  }
  if (!canvas) return {};
  const editing = active && canvas.writable;
  const add = (text: string) => edit({ id: null, text, version: doc.seq, start: 0, end: 0 });
  return {
    trigger: canvas.writable && (
      <Button
        aria-pressed={active}
        variant={active ? "attach" : "outline"}
        onClick={() => toggle(!active)}
      >
        {active ? "退出共创" : "共创画布"}
      </Button>
    ),
    toolbar: (
      <>
        {editing && (
          <div className="flex flex-wrap items-center gap-2 rounded-lg bg-muted p-3 text-body-sm">
            <span className="mr-auto">划选正文，交给 @Bot 修改</span>
            <Button variant="outline" size="sm" onClick={() => add("")}>
              新增段落
            </Button>
            <Button variant="outline" size="sm" onClick={() => add(sample)}>
              插入表格和图表
            </Button>
          </div>
        )}
        {canvas.offline && (
          <p className="text-body-sm text-muted-foreground">暂时无法查看协作状态，正在重连</p>
        )}
        {draft && <Editor draft={draft} doc={doc} canvas={canvas} close={() => edit()} />}
      </>
    ),
    wrap: (id: string, content: ReactNode) => {
      const paragraphs = doc.nodes[id]?.props.text?.split(/\n\s*\n/) ?? [];
      const peers = canvas.peers
        .filter((p) => p.nodeId === id)
        .map((p) => {
          const quote =
            p.paragraph && paragraphs.length > 1
              ? paragraphs[p.paragraph - 1]?.trim().slice(0, 18)
              : undefined;
          return quote ? p.name + " 正在编辑「" + quote + "」" : p.name + " 正在编辑此段";
        });
      const node = doc.nodes[id];
      if (!node) return content;
      function open(selection: string) {
        const text = node!.props.text ?? "";
        const start =
          selection && text.indexOf(selection) === text.lastIndexOf(selection)
            ? text.indexOf(selection)
            : -1;
        edit({
          id,
          text,
          version: node!.version,
          start: Math.max(0, start),
          end: start < 0 ? 0 : start + selection.length,
        });
      }
      return (
        <div
          className={editing || peers.length ? "border-l-2 border-brand pl-3" : "contents"}
          onMouseUp={(e) => {
            if (
              !(e.target instanceof Element) ||
              !e.target.closest(".mdoc-text") ||
              e.target.closest("button, input, select, a")
            )
              return;
            const range = window.getSelection();
            if (
              editing &&
              range?.toString().trim() &&
              e.currentTarget.contains(range.anchorNode) &&
              e.currentTarget.contains(range.focusNode)
            )
              open(range.toString());
          }}
        >
          {(editing || peers.length > 0) && (
            <div className="mb-2 flex items-center gap-3 text-label-md text-brand">
              {editing && (
                <button type="button" onClick={() => open("")}>
                  编辑此段
                </button>
              )}
              {!!peers.length && <span>{peers.join(" · ")}</span>}
            </div>
          )}
          {content}
        </div>
      );
    },
  };
}

function Editor({
  draft,
  doc,
  canvas,
  close,
}: {
  draft: Draft;
  doc: DocSnapshot;
  canvas: Canvas;
  close: () => void;
}) {
  const area = useRef<HTMLTextAreaElement>(null);
  const [text, change] = useState(draft.text);
  const [range, select] = useState({ start: draft.start, end: draft.end });
  const [picked, pick] = useState<string>();
  const bot = canvas.bots.find((item) => item.id === picked)?.id ?? canvas.bots[0]?.id ?? "";
  const [reference, notes] = useState("");
  const [proposal, preview] = useState<string>();
  const [task, choose] = useState<ApiBody<"POST /api/docs/:id/suggest">["task"]>("改写");
  const selection = text.slice(range.start, range.end);
  const current = draft.id ? doc.nodes[draft.id] : undefined;
  const version = draft.id ? current?.version : doc.seq;
  const conflict = draft.version !== version;
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const suggest = useAction(async () => {
    const request = new AbortController();
    controller.current = request;
    try {
      const result = await canvas.suggest(
        { botId: bot, reference, selection, task },
        request.signal,
      );
      if (!request.signal.aborted) preview(result);
    } catch (error) {
      if (!request.signal.aborted) throw error;
    } finally {
      controller.current = null;
    }
  });
  // 回执丢失时，推送可能已更新在线版本。原样重试才不会把同一段追加两次。
  const [uncertain, retry] = useState<Save>();
  const save = useAction(async () => {
    const body = uncertain ?? {
      nodeId: current?.type === "Markdown" ? draft.id : null,
      text,
      version: current?.type === "Markdown" ? current.version : doc.seq,
      idempotencyKey: randomId(),
    };
    try {
      await canvas.save(body);
      close();
    } catch (error) {
      if (
        error instanceof SyntaxError ||
        error instanceof TypeError ||
        (error instanceof ApiFailure && (error.status === 0 || error.status >= 500))
      ) {
        retry(body);
        throw new Error("未收到保存结果。重试会核对这次提交，不会重复追加。", { cause: error });
      }
      retry(undefined);
      throw error;
    }
  });
  const busy = suggest.pending || save.pending;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !busy) close();
      }}
    >
      <DialogContent
        aria-describedby={undefined}
        className="max-h-[90dvh] max-w-2xl overflow-y-auto"
        showCloseButton={false}
        onInteractOutside={(e) => e.preventDefault()}
        onEscapeKeyDown={(e) => {
          if (busy || text !== draft.text || proposal !== undefined || uncertain)
            e.preventDefault();
        }}
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          area.current?.focus();
          area.current?.setSelectionRange(draft.start, draft.end);
        }}
      >
        <DialogTitle>{draft.id ? "编辑正文" : "新增正文"}</DialogTitle>
        {!canvas.writable && <p role="alert">写入权限已变更，请先复制草稿，再联系文档维护者。</p>}
        {conflict && (
          <div className="space-y-2 rounded-lg bg-muted p-3 text-body-sm">
            <strong>在线版本已变化</strong>
            <p className="max-h-40 overflow-auto whitespace-pre-wrap">
              {current?.props.text ??
                (draft.id ? "原段落已移除，可将草稿另存为新段落" : "新增内容将追加到最新文档末尾")}
            </p>
          </div>
        )}
        <label className="grid gap-2 text-label-md">
          {conflict ? "我的草稿" : "Markdown · 选中文字后可请 Bot 修改"}
          <textarea
            ref={area}
            aria-label="正文"
            className="min-h-40 w-full rounded-lg border bg-background p-3 text-body-md"
            value={text}
            readOnly={busy || proposal !== undefined || !!uncertain || !canvas.writable}
            onSelect={(e) => {
              if (draft.id && !busy && proposal === undefined)
                canvas.editing(draft.id, text, e.currentTarget.selectionStart);
              if (!busy && proposal === undefined)
                select({
                  start: e.currentTarget.selectionStart,
                  end: e.currentTarget.selectionEnd,
                });
            }}
            onChange={(e) => {
              if (draft.id) canvas.editing(draft.id, e.target.value, e.target.selectionStart);
              change(e.target.value);
              select({ start: 0, end: 0 });
            }}
          />
        </label>
        {proposal !== undefined ? (
          <div className="space-y-3 text-body-sm">
            <div className="grid gap-3 sm:grid-cols-2">
              <div className="rounded-lg bg-muted p-3">
                <strong>原文</strong>
                <p className="whitespace-pre-wrap wrap-anywhere">{selection}</p>
              </div>
              <div className="rounded-lg bg-brand-container p-3">
                <strong>建议</strong>
                <p className="whitespace-pre-wrap wrap-anywhere">{proposal}</p>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <Button variant="ghost" onClick={() => preview(undefined)}>
                丢弃建议
              </Button>
              <Button
                onClick={() => {
                  change(text.slice(0, range.start) + proposal + text.slice(range.end));
                  preview(undefined);
                  select({ start: 0, end: 0 });
                }}
              >
                接受到草稿
              </Button>
            </div>
          </div>
        ) : uncertain || !canvas.writable ? null : canvas.bots.length ? (
          <fieldset disabled={busy} className="grid gap-2 text-body-sm">
            <div className="flex flex-wrap items-center gap-2">
              <select
                className="max-w-full rounded-md border bg-background p-2"
                aria-label="选择 Bot"
                value={bot}
                onChange={(e) => pick(e.target.value)}
              >
                {canvas.bots.map((item) => (
                  <option key={item.id} value={item.id}>
                    @{item.name}
                  </option>
                ))}
              </select>
              {(["改写", "补数据", "缩短"] as const).map((item) => (
                <Button
                  key={item}
                  size="sm"
                  variant={task === item ? "attach" : "ghost"}
                  aria-pressed={task === item}
                  onClick={() => choose(item)}
                >
                  {item}
                </Button>
              ))}
              <Button
                size="sm"
                variant="outline"
                disabled={!selection.trim() || !bot}
                onClick={() => void suggest.run()}
              >
                {suggest.pending ? "生成中…" : "生成建议"}
              </Button>
            </div>
            <Input
              aria-label="参考资料"
              placeholder={
                task === "补数据"
                  ? "粘贴数据来源或数值，缺失数据将标为待确认"
                  : "补充要求或参考资料（可选）"
              }
              value={reference}
              onChange={(e) => notes(e.target.value)}
            />
          </fieldset>
        ) : (
          <p>{canvas.botError ?? "团队暂无 Bot，可直接编辑正文"}</p>
        )}
        {suggest.pending && (
          <Button variant="outline" onClick={() => controller.current?.abort()}>
            停止生成
          </Button>
        )}
        {(save.error || suggest.error) && (
          <p role="alert" className="text-body-sm text-destructive">
            {save.error ?? suggest.error}
          </p>
        )}
        <div className="flex flex-wrap justify-end gap-2">
          <Button variant="ghost" disabled={busy} onClick={close}>
            {conflict ? "保留在线版" : "取消"}
          </Button>
          <Button
            disabled={
              busy ||
              !canvas.writable ||
              proposal !== undefined ||
              !text.trim() ||
              (!!draft.id && text === draft.text && !conflict)
            }
            onClick={() => void save.run()}
          >
            {save.pending
              ? "保存中…"
              : uncertain
                ? "重试保存"
                : conflict
                  ? current?.type === "Markdown"
                    ? "使用我的版本"
                    : "追加我的草稿"
                  : "保存到文档"}
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
