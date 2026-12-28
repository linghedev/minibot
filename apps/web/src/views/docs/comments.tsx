/** 阅读器外层管理选区和批注栏。用 Range 和高亮层标记原文，不改写文档运行时管理的 DOM。 */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router";
import {
  commentSchema,
  sendMessageBodySchema,
  type ApiBody,
  type Bot,
  type Member,
  type DocPage,
  type DocComment,
  type CommentAnchor,
} from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import { useAction } from "#lib/use-action.ts";
import { usePaths } from "#lib/paths.ts";
import { schemaProblem } from "#lib/form.ts";
import { workspaceProblem } from "#lib/bots/workspace.ts";
import { locate, reviewRequest } from "./comments.logic.ts";

type Input = ApiBody<"POST /api/docs/:id/comments">;
/** 只在团队在线文档中提供。历史正文在成员展开对比时才读取。 */
export type Review = {
  threads: DocComment[];
  loading: boolean;
  error: string | undefined;
  retry: () => void;
  me: string | undefined;
  members: Member[];
  bots: Bot[];
  bot: Bot | undefined;
  choose: (id: string) => void;
  write: (input: Input) => Promise<DocComment>;
  send: (text: string) => Promise<string>;
  previous: (anchor: CommentAnchor) => Promise<string | undefined>;
};
type Target = { anchor: CommentAnchor; id?: string };
function Composer({
  target,
  review,
  finish,
}: {
  target: Target;
  review: Review;
  finish: (id?: string) => void;
}) {
  const [text, edit] = useState("");
  const [picked, pick] = useState<string[]>([]);
  const field = useRef<HTMLTextAreaElement>(null);
  const save = useAction(async () => {
    const input: Input = target.id
      ? { op: "reply", id: target.id, picked, text }
      : { op: "create", anchor: target.anchor, picked, text };
    const issue = schemaProblem(commentSchema, input);
    if (issue) throw new Error(issue);
    finish((await review.write(input)).id);
  });
  const match = text.match(/@([^@\n]*)$/);
  const names = [
    ...review.members.map((m) => ({ kind: "成员", name: m.name, id: m.id })),
    ...review.bots.map((b) => ({ kind: "Bot", name: b.name, id: b.id })),
  ];
  return (
    <div className="space-y-2">
      {!target.id && (
        <blockquote className="line-clamp-3 border-l-2 border-brand pl-3 text-muted-foreground">
          {target.anchor.quote}
        </blockquote>
      )}
      <textarea
        autoFocus
        ref={field}
        aria-label={target.id ? "回复内容" : "批注内容"}
        className="w-full resize-y rounded-md border bg-background p-3"
        rows={3}
        placeholder="输入意见，@ 成员或 Bot"
        value={text}
        onChange={(e) => edit(e.target.value)}
        disabled={save.pending}
      />
      {match && (
        <div className="max-h-36 overflow-y-auto">
          {names
            .filter((n) => n.name.includes(match[1] ?? ""))
            .map((n) => (
              <button
                key={n.kind + n.id}
                className="flex w-full justify-between rounded-md px-2 py-1 hover:bg-accent"
                onClick={() => {
                  pick([...picked.filter((id) => id !== n.id), n.id]);
                  edit(text.slice(0, match.index) + "@" + n.name + " ");
                  field.current?.focus();
                }}
              >
                {n.name}
                <span className="text-muted-foreground">{n.kind}</span>
              </button>
            ))}
        </div>
      )}
      {save.error && (
        <p role="alert" className="text-destructive">
          {save.error}
        </p>
      )}
      <div className="flex items-center justify-end gap-2">
        <Button
          variant="ghost"
          size="sm"
          onClick={() => {
            edit(text + "@");
            field.current?.focus();
          }}
        >
          @ 提及
        </Button>
        <Button variant="ghost" size="sm" disabled={save.pending} onClick={() => finish()}>
          取消
        </Button>
        <Button size="sm" disabled={save.pending} onClick={() => void save.run()}>
          {save.pending ? "发送中…" : target.id ? "发送回复" : "发表批注"}
        </Button>
      </div>
    </div>
  );
}

function Comparison({
  review,
  anchor,
  after,
}: {
  review: Review;
  anchor: CommentAnchor;
  after: string | undefined;
}) {
  const [before, set] = useState<string>();
  const load = useAction(async () => set(await review.previous(anchor)));
  return (
    <div>
      <Button
        size="sm"
        variant="ghost"
        disabled={load.pending}
        onClick={() => (load.done ? load.reset() : void load.run())}
      >
        {load.pending ? "读取中…" : load.done ? "收起对比" : "对比修改"}
      </Button>
      {load.error && <p role="alert">{load.error}</p>}
      {load.done &&
        (before === after ? (
          <p>这段正文没有变化</p>
        ) : (
          <div className="space-y-2 whitespace-pre-wrap">
            <p className="text-muted-foreground">批注时 · 第 {anchor.seq} 版</p>
            <del>{before}</del>
            <p className="text-brand">当前正文</p>
            <ins>{after ?? "原段落已删除"}</ins>
          </div>
        ))}
    </div>
  );
}

function SendReview({ review, id }: { review: Review; id: string }) {
  const paths = usePaths();
  const [link, set] = useState("");
  const { bot, bots } = review;
  const problem = bot ? workspaceProblem(bot) : "还没有可用的 Bot";
  const send = useAction(async () => {
    if (!bot) return;
    const text = reviewRequest(id, review.threads);
    const error = schemaProblem(sendMessageBodySchema, { text });
    if (error) throw new Error(error);
    set(paths.botMessage(bot.id, await review.send(text)));
  });
  return (
    <div className="space-y-2 border-t p-4">
      <div className="flex items-center gap-2">
        <select
          aria-label="修改文档的 Bot"
          className="min-w-0 flex-1 rounded-md border bg-background p-2"
          value={bot?.id ?? ""}
          disabled={send.pending}
          onChange={(e) => review.choose(e.target.value)}
        >
          {bots.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
        <Button
          disabled={!!problem || send.pending || !!review.error}
          onClick={() => void send.run()}
        >
          {send.pending ? "发送中…" : "交给 Bot 修改"}
        </Button>
      </div>
      {problem && <p className="text-muted-foreground">{problem}</p>}
      {send.error && (
        <p role="alert" className="text-destructive">
          {send.error}
        </p>
      )}
      {link && (
        <Link className="text-brand" to={link}>
          查看对话和修改结果
        </Link>
      )}
    </div>
  );
}

type Marker = { id: string; top: number; index: number };
type SelectionNote = { anchor: CommentAnchor; top: number; left: number };

/** 监听正文重排和选区变化。批注入口留在文档页，窄屏跳转时收起批注栏。 */
export function useComments(review: Review | undefined, { info, snapshot }: DocPage) {
  const root = useRef<HTMLDivElement>(null);
  const [open, show] = useState(false);
  const [target, compose] = useState<Target>();
  const [selected, select] = useState<SelectionNote>();
  const [active, focus] = useState("");
  const [missing, warn] = useState("");
  const [markers, mark] = useState<Marker[]>([]);
  const threads = review?.threads;
  const change = useAction(async (input: Input) => review?.write(input));
  useEffect(() => {
    const area = root.current;
    if (!area || !threads) return;
    function read() {
      const selection = window.getSelection();
      if (!area || !selection?.rangeCount || selection.isCollapsed) return select(undefined);
      const range = selection.getRangeAt(0);
      const node =
        range.startContainer.parentElement?.closest<HTMLElement>('[data-type="Markdown"]');
      const nodeId = node?.dataset.node;
      if (
        !node ||
        !nodeId ||
        !area.contains(node) ||
        !node.contains(range.endContainer) ||
        node.closest('[data-type="Repeat"]')
      )
        return select(undefined);
      const prefix = range.cloneRange();
      prefix.selectNodeContents(node);
      prefix.setEnd(range.startContainer, range.startOffset);
      const quote = range.toString();
      if (!quote.trim()) return select(undefined);
      const rect = range.getBoundingClientRect(),
        box = area.getBoundingClientRect();
      select({
        anchor: { nodeId, seq: snapshot.seq, quote, offset: prefix.toString().length },
        top: rect.top - box.top - 32,
        left: Math.max(0, Math.min(rect.left - box.left, box.width - 96)),
      });
    }
    document.addEventListener("selectionchange", read);
    return () => document.removeEventListener("selectionchange", read);
  }, [threads, snapshot.seq]);
  useLayoutEffect(() => {
    const area = root.current;
    if (!area || !threads) return;
    function layout() {
      if (!area || !threads) return;
      const box = area.getBoundingClientRect();
      const ranges: Range[] = [],
        chosen: Range[] = [];
      const next: Marker[] = [];
      threads.forEach((t, i) => {
        if (t.resolved && active !== t.id) return;
        const range = locate(area, t.anchor);
        if (!range || !range.getClientRects().length) return;
        next.push({ id: t.id, index: i + 1, top: range.getBoundingClientRect().top - box.top });
        if (t.id === active) chosen.push(range);
        else ranges.push(range);
      });
      let bottom = -28;
      for (const item of next.toSorted((a, b) => a.top - b.top)) {
        item.top = Math.max(item.top, bottom + 28);
        bottom = item.top;
      }
      mark(next);
      if (CSS.highlights) {
        CSS.highlights.set("doc-comments", new Highlight(...ranges));
        CSS.highlights.set("doc-current", new Highlight(...chosen));
      }
    }
    layout();
    const observer = new ResizeObserver(layout);
    observer.observe(area);
    const content = area.querySelector(".mdoc");
    const changes = new MutationObserver(layout);
    if (content) changes.observe(content, { subtree: true, childList: true, characterData: true });
    return () => {
      observer.disconnect();
      changes.disconnect();
      CSS.highlights?.delete("doc-comments");
      CSS.highlights?.delete("doc-current");
    };
  }, [threads, active]);
  if (!review || !threads) return {};
  const count = threads.filter((t) => !t.resolved).length;
  const mine = threads.filter(
    (t) =>
      !t.resolved && t.messages.some((m) => m.mentions?.members.some((id) => id === review.me)),
  ).length;
  function jump(thread: DocComment) {
    const area = root.current;
    const range = area && locate(area, thread.anchor);
    if (!range || !range.getClientRects().length) {
      warn(thread.id);
      return;
    }
    warn("");
    focus(thread.id);
    if (window.innerWidth < 768) show(false);
    const scroller = area?.closest("[data-doc-scroll]");
    if (scroller)
      scroller.scrollTop +=
        range.getBoundingClientRect().top -
        scroller.getBoundingClientRect().top -
        scroller.clientHeight / 2;
  }
  const finish = (id?: string) => {
    compose(undefined);
    if (id) {
      focus(id);
      requestAnimationFrame(() =>
        document.getElementById("comment-" + id)?.scrollIntoView({ block: "nearest" }),
      );
    }
  };
  return {
    root,
    toggle: (
      <Button variant={open ? "attach" : "ghost"} size="sm" onClick={() => show(!open)}>
        批注 {review.loading ? "…" : review.error ? "!" : count}
        {mine > 0 && <span className="text-brand">· {mine} 条提到我</span>}
      </Button>
    ),
    markers: (
      <>
        {markers.map((m) => (
          <button
            key={m.id}
            style={{ top: m.top }}
            className="absolute -right-5 z-1 size-5 rounded-full bg-brand-container text-label-md text-brand hover:bg-selected md:-right-7"
            aria-label={`查看批注 ${m.index}`}
            onClick={() => {
              focus(m.id);
              show(true);
              requestAnimationFrame(() =>
                document.getElementById("comment-" + m.id)?.scrollIntoView({ block: "nearest" }),
              );
            }}
          >
            {m.index}
          </button>
        ))}
        {selected && !target && (
          <div className="absolute z-20" style={{ top: selected.top, left: selected.left }}>
            <Button
              size="sm"
              onMouseDown={(e) => e.preventDefault()}
              onClick={() => {
                compose({ anchor: selected.anchor });
                show(true);
                select(undefined);
                window.getSelection()?.removeAllRanges();
              }}
            >
              添加批注
            </Button>
          </div>
        )}
      </>
    ),
    panel: (
      <aside
        hidden={!open}
        aria-label="文档批注"
        className="absolute inset-y-0 right-0 z-20 flex [&[hidden]]:hidden w-full flex-col border-l bg-background text-body-sm wrap-anywhere md:static md:w-80"
      >
        <div className="flex items-center justify-between border-b px-4 py-3">
          <strong>批注 · {count} 条未解决</strong>
          <Button variant="ghost" size="sm" onClick={() => show(false)}>
            收起
          </Button>
        </div>
        {target && !target.id && (
          <div className="border-b p-4">
            <Composer target={target} review={review} finish={finish} />
          </div>
        )}
        <div className="min-h-0 flex-1 overflow-y-auto">
          {review.loading ? (
            <p className="p-4">正在读取批注…</p>
          ) : review.error ? (
            <p role="alert" className="p-4">
              {review.error}
              <Button size="sm" onClick={review.retry}>
                重试
              </Button>
            </p>
          ) : (
            !threads.length &&
            !target && (
              <p className="p-4 text-muted-foreground">选中正文段落里的文字即可添加批注。</p>
            )
          )}
          {threads.map((thread, i) => (
            <article
              key={thread.id}
              id={"comment-" + thread.id}
              className={`space-y-3 border-b p-4 ${active === thread.id ? "bg-brand-container" : ""}`}
            >
              <button
                className="line-clamp-3 w-full border-l-2 border-brand pl-2 text-left text-muted-foreground hover:text-brand"
                title="跳回原文"
                onClick={() => jump(thread)}
              >
                {i + 1} · {thread.anchor.quote}
              </button>
              {missing === thread.id && <p role="status">原文已变化或当前不可见</p>}
              {thread.messages.map((m) => (
                <div key={m.id}>
                  <strong>{m.author}</strong>
                  {m.mentions?.members.some((id) => id === review.me) && (
                    <span className="ml-2 text-brand">提到我</span>
                  )}{" "}
                  <time className="text-label-md text-muted-foreground">
                    {new Date(m.time).toLocaleString("zh-CN", {
                      month: "numeric",
                      day: "numeric",
                      hour: "2-digit",
                      minute: "2-digit",
                    })}
                  </time>
                  <p className="whitespace-pre-wrap">{m.text}</p>
                </div>
              ))}
              {snapshot.seq !== thread.anchor.seq && (
                <Comparison
                  review={review}
                  anchor={thread.anchor}
                  after={snapshot.nodes[thread.anchor.nodeId]?.props.text}
                />
              )}
              {target?.id === thread.id ? (
                <Composer target={target} review={review} finish={finish} />
              ) : (
                <div className="flex items-center gap-1">
                  {thread.resolved ? (
                    <span className="text-muted-foreground">已解决</span>
                  ) : (
                    <Button
                      variant="ghost"
                      size="sm"
                      disabled={!!target}
                      onClick={() => compose(thread)}
                    >
                      回复
                    </Button>
                  )}
                  <Button
                    variant="ghost"
                    size="sm"
                    disabled={change.pending}
                    onClick={() =>
                      void change.run({ op: "resolve", id: thread.id, resolved: !thread.resolved })
                    }
                  >
                    {thread.resolved ? "重新打开" : "标记已解决"}
                  </Button>
                </div>
              )}
            </article>
          ))}
        </div>
        {change.error && (
          <p role="alert" className="p-3 text-destructive">
            {change.error}
          </p>
        )}
        {!!count && <SendReview review={review} id={info.id} />}
      </aside>
    ),
  };
}
