/** 侧栏管理、对话插入和消息另存共用一个弹窗。只有插入入口持有当前输入框的回调。 */
import {
  type CannedReply,
  type CannedReplyBody,
  cannedReplyBodySchema,
} from "@minibot/protocol/api";
import { createContext, useContext, useState, type ReactNode } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogHeader,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

import { filterReplies } from "./canned-replies.logic.ts";

type Request = { insert?: (text: string) => void; message?: string };
const OpenReplies = createContext<((request: Request) => void) | null>(null);

/** 未挂载团队外框的独立预览不显示入口。 */
export function useOpenReplies() {
  return useContext(OpenReplies);
}
type Source = {
  items: CannedReply[] | undefined;
  error?: string | undefined;
  retry?: () => void;
  save: (body: CannedReplyBody, id?: string) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
};

/** 由外框提供团队数据，设计稿可传本地列表。 */
export function ReplyProvider({ children, ...source }: Source & { children: ReactNode }) {
  const [request, open] = useState<Request>();
  return (
    <OpenReplies value={open}>
      {children}
      {request && <ReplyDialog source={source} request={request} close={() => open(undefined)} />}
    </OpenReplies>
  );
}

function ReplyDialog({
  source,
  request,
  close,
}: {
  source: Source;
  request: Request;
  close: () => void;
}) {
  const { items = [], error, retry } = source;
  const [query, setQuery] = useState("");
  const [filter, setFilter] = useState("");
  const [editing, setEditing] = useState<(CannedReplyBody & { id?: string }) | undefined>(
    request.message === undefined ? undefined : { body: request.message, title: "", category: "" },
  );
  const [deleting, setDeleting] = useState<CannedReply>();
  const action = useAction(async () => {
    if (deleting) await source.remove(deleting.id);
    else if (editing) {
      const { id, ...body } = editing;
      const problem = schemaProblem(cannedReplyBodySchema, body);
      if (problem) throw new Error(problem);
      await source.save(body, id);
    }
  });
  const { categories, category, visible } = filterReplies(items, filter, query);
  function choose(reply: CannedReply) {
    if (!request.insert) {
      setEditing(reply);
      return;
    }
    request.insert(reply.body);
    close();
  }
  function title() {
    if (deleting) return "删除常用回复";
    if (editing?.id) return "编辑常用回复";
    if (request.message !== undefined) return "保存为常用回复";
    if (editing) return "新建常用回复";
    return request.insert ? "插入常用回复" : "常用回复";
  }
  function back() {
    if (request.message !== undefined) return close();
    action.reset();
    setEditing(undefined);
    setDeleting(undefined);
  }
  async function submit() {
    if (!(await action.run())) return;
    if (editing) {
      setQuery("");
      setFilter("");
    }
    back();
  }
  return (
    <Dialog
      open
      onOpenChange={(next) => {
        if (!next && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[85dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title()}</DialogTitle>
          <DialogDescription>
            {deleting
              ? "删除后，所有成员都无法再选用这条回复。"
              : editing
                ? "保存后，团队所有成员都能查看和编辑。"
                : request.insert
                  ? "选中后填入输入框，确认发送前还可以修改。"
                  : "团队成员可以共同维护这些回复。"}
          </DialogDescription>
        </DialogHeader>
        {editing || deleting ? (
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              if (!action.pending) void submit();
            }}
          >
            {editing && (
              <fieldset disabled={action.pending} className="grid min-w-0 gap-3">
                <div className="grid gap-1.5">
                  <Label htmlFor="reply-title">标题</Label>
                  <Input
                    id="reply-title"
                    autoFocus
                    placeholder="例如，提交问题"
                    value={editing.title}
                    onChange={(e) => setEditing({ ...editing, title: e.target.value })}
                  />
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="reply-category">分类</Label>
                  <Input
                    id="reply-category"
                    list="reply-categories"
                    placeholder="输入或选择分类"
                    value={editing.category}
                    onChange={(e) => setEditing({ ...editing, category: e.target.value })}
                  />
                  <datalist id="reply-categories">
                    {categories.map((c) => (
                      <option key={c} value={c} />
                    ))}
                  </datalist>
                </div>
                <div className="grid gap-1.5">
                  <Label htmlFor="reply-body">正文</Label>
                  <Textarea
                    id="reply-body"
                    className="max-h-64"
                    value={editing.body}
                    onChange={(e) => setEditing({ ...editing, body: e.target.value })}
                  />
                </div>
              </fieldset>
            )}
            {deleting && <p className="text-title wrap-anywhere">{deleting.title}</p>}
            {action.error && (
              <FieldHint error role="alert">
                {action.error}
              </FieldHint>
            )}
            <DialogFooter>
              <Button type="button" disabled={action.pending} variant="outline" onClick={back}>
                取消
              </Button>
              <Button
                type="submit"
                variant={deleting ? "destructive-soft" : "default"}
                disabled={action.pending}
              >
                {deleting
                  ? action.pending
                    ? "删除中…"
                    : "确认删除"
                  : action.pending
                    ? "保存中…"
                    : "保存"}
              </Button>
            </DialogFooter>
          </form>
        ) : (
          <>
            <div className="flex items-center gap-2">
              <Input
                type="search"
                aria-label="搜索标题或正文"
                placeholder="搜索标题或正文"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
              />
              <Button onClick={() => setEditing({ title: "", category, body: "" })}>
                新建回复
              </Button>
            </div>
            {categories.length > 0 && (
              <div className="flex max-h-24 flex-wrap gap-1 overflow-y-auto">
                {["", ...categories].map((c) => (
                  <Button
                    key={c}
                    size="sm"
                    className="max-w-full"
                    aria-pressed={category === c}
                    variant={category === c ? "outline-muted" : "ghost"}
                    onClick={() => setFilter(c)}
                  >
                    <span className="truncate">{c || "全部分类"}</span>
                  </Button>
                ))}
              </div>
            )}
            {error ? (
              <div role="alert">
                {error}
                <Button variant="ghost" onClick={retry}>
                  重试
                </Button>
              </div>
            ) : !source.items ? (
              <p>加载中…</p>
            ) : !visible.length ? (
              <p className="py-8 text-center text-body-sm text-muted-foreground">
                {items.length ? "没有匹配的回复" : "还没有常用回复"}
              </p>
            ) : (
              <ul className="max-h-[48dvh] divide-y overflow-y-auto">
                {visible.map((r) => (
                  <li key={r.id} className="flex items-center gap-1 py-2">
                    <button
                      type="button"
                      className="min-w-0 flex-1 cursor-pointer rounded-md p-2 text-left hover:bg-accent"
                      onClick={() => choose(r)}
                    >
                      <span className="flex items-baseline gap-2">
                        <span className="truncate text-title">{r.title}</span>
                        <span className="max-w-1/2 truncate text-label-sm text-muted-foreground">
                          {r.category}
                        </span>
                      </span>
                      <span className="mt-1 line-clamp-2 text-body-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                        {r.body}
                      </span>
                    </button>
                    {request.insert ? (
                      <Button variant="outline" size="sm" onClick={() => choose(r)}>
                        插入
                      </Button>
                    ) : (
                      <>
                        <Button variant="ghost" size="sm" onClick={() => setEditing(r)}>
                          编辑
                        </Button>
                        <Button variant="destructive" size="sm" onClick={() => setDeleting(r)}>
                          删除
                        </Button>
                      </>
                    )}
                  </li>
                ))}
              </ul>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
