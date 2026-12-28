/** 团队公告列表和编辑表单。打开页面不自动确认，只有成员主动点击才发送回执。 */
import {
  announcementSchema,
  type Announcement,
  type AnnouncementDraft,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Badge } from "#components/ui/badge.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";

type Actions = {
  onSave: (draft: AnnouncementDraft, id?: string) => Promise<unknown>;
  onRead: (post: Announcement) => Promise<unknown>;
  onArchive: (id: string) => Promise<unknown>;
};
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
function localTime(ms: number | null) {
  if (ms === null) return "";
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function Editor({
  post,
  onSave,
  onClose,
}: {
  post: Announcement | null;
  onSave: Actions["onSave"];
  onClose: () => void;
}) {
  const [title, setTitle] = useState(post?.title ?? "");
  const [body, setBody] = useState(post?.body ?? "");
  const [deadline, setDeadline] = useState(localTime(post?.deadline ?? null));
  const [pinned, setPinned] = useState(post?.pinned ?? false);
  const save = useAction(async () => {
    const draft = { title, body, pinned, deadline: deadline ? new Date(deadline).getTime() : null };
    const problem = schemaProblem(announcementSchema, draft);
    if (problem) throw new Error(problem);
    await onSave(draft, post?.id);
    onClose();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{post ? "编辑公告" : "发布公告"}</DialogTitle>
        <DialogDescription>
          {post
            ? "修改标题、正文或截止时间后，其他成员需要重新确认。"
            : "所有团队成员都能看到这条公告。"}
        </DialogDescription>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="post-title">标题</Label>
            <Input id="post-title" value={title} onChange={(e) => setTitle(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="post-body">正文</Label>
            <Textarea id="post-body" value={body} onChange={(e) => setBody(e.target.value)} />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="post-deadline">截止时间（可选）</Label>
            <Input
              type="datetime-local"
              id="post-deadline"
              value={deadline}
              onChange={(e) => setDeadline(e.target.value)}
            />
          </div>
          <div className="flex items-center justify-between">
            <Label htmlFor="post-pin">置顶公告</Label>
            <Switch id="post-pin" checked={pinned} onCheckedChange={setPinned} />
          </div>
          {save.error && <FieldHint error>{save.error}</FieldHint>}
          <DialogFooter>
            <Button variant="ghost" disabled={save.pending} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "正在保存" : post ? "保存" : "发布"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Post({
  post,
  onRead,
  onArchive,
  onEdit,
}: { post: Announcement; onEdit: () => void } & Pick<Actions, "onRead" | "onArchive">) {
  const action = useAction(async () => {
    if (post.receipts) await onArchive(post.id);
    else await onRead(post);
  });
  const [confirm, setConfirm] = useState(false);
  const read = post.receipts?.filter((r) => r.read) ?? [];
  const unread = post.receipts?.filter((r) => !r.read) ?? [];
  const now = useNow(post.deadline !== null && !post.archived);
  return (
    <article className="space-y-3 border-b py-6 first:pt-0">
      <div className="flex flex-wrap items-center gap-2">
        {post.pinned && !post.archived && <Badge variant="brand">置顶</Badge>}
        {!post.read && !post.archived && <Badge variant="attention">未读</Badge>}
        <h2 className="min-w-0 text-headline-md wrap-anywhere">{post.title}</h2>
      </div>
      <div className="flex flex-wrap gap-x-3 gap-y-1 text-label-md text-muted-foreground">
        <span>{post.author}</span>
        <span>{dateFormat.format(post.createdAt)} 发布</span>
        {post.updatedAt !== null && <span>已更新 · {dateFormat.format(post.updatedAt)}</span>}
        {post.deadline !== null && (
          <span className={post.deadline < now && !post.archived ? "text-attention" : ""}>
            {post.deadline < now && !post.archived ? "已截止" : "截止"} ·{" "}
            {dateFormat.format(post.deadline)}
          </span>
        )}
      </div>
      <p className="text-body-md whitespace-pre-wrap wrap-anywhere">{post.body}</p>
      <div className="flex flex-wrap items-start justify-between gap-3">
        {post.receipts ? (
          <details className="min-w-0 text-body-sm text-muted-foreground">
            <summary className="cursor-pointer py-1 hover:text-foreground">
              {read.length} 人已读 · {unread.length} 人未读
            </summary>
            <p className="mt-2 wrap-anywhere">已读：{read.map((m) => m.name).join("、") || "无"}</p>
            <p className="wrap-anywhere">未读：{unread.map((m) => m.name).join("、") || "无"}</p>
          </details>
        ) : post.read ? (
          <span className="text-label-md text-muted-foreground">已读</span>
        ) : (
          !post.archived && (
            <Button
              size="sm"
              variant="outline"
              disabled={action.pending}
              onClick={() => void action.run()}
            >
              {action.pending ? "正在确认" : "标记已读"}
            </Button>
          )
        )}
        {post.receipts && !post.archived && (
          <div className="flex gap-1">
            <Button variant="ghost" size="sm" onClick={onEdit}>
              编辑
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setConfirm(true)}>
              归档
            </Button>
          </div>
        )}
      </div>
      {confirm && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!action.pending) setConfirm(open);
          }}
        >
          <DialogContent>
            <DialogTitle>归档公告？</DialogTitle>
            <DialogDescription>
              归档后，成员仍可在「已归档」中查看，不能再编辑或确认已读。
            </DialogDescription>
            {action.error && <FieldHint error>{action.error}</FieldHint>}
            <DialogFooter>
              <Button variant="ghost" disabled={action.pending} onClick={() => setConfirm(false)}>
                取消
              </Button>
              <Button
                disabled={action.pending}
                onClick={() =>
                  void action.run().then((ok) => {
                    if (ok) setConfirm(false);
                  })
                }
              >
                {action.pending ? "正在归档" : "确认归档"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
      {!post.receipts && action.error && <FieldHint error>{action.error}</FieldHint>}
    </article>
  );
}

const filters = ["全部", "未读", "置顶", "已归档"] as const;
/** 归档公告只出现在归档页。发布成功后回到全部，避免新公告被筛选隐藏。 */
export function AnnouncementsView({
  posts,
  onSave,
  onRead,
  onArchive,
}: { posts: Announcement[] } & Actions) {
  const [filter, setFilter] = useState<(typeof filters)[number]>("全部");
  const [editing, setEditing] = useState<Announcement | null>();
  const active = posts.filter((p) => !p.archived);
  const unread = active.filter((p) => !p.read);
  const lists = {
    全部: active,
    未读: unread,
    置顶: active.filter((p) => p.pinned),
    已归档: posts.filter((p) => p.archived),
  };
  const empty = {
    全部: "还没有公告",
    未读: "没有未读公告",
    置顶: "没有置顶公告",
    已归档: "没有已归档的公告",
  };
  return (
    <Page title="公告" narrow actions={<Button onClick={() => setEditing(null)}>发布公告</Button>}>
      <nav aria-label="筛选公告" className="flex flex-wrap gap-1 border-b pb-3">
        {filters.map((f) => (
          <Button
            key={f}
            variant={filter === f ? "outline-muted" : "ghost"}
            size="sm"
            aria-pressed={filter === f}
            onClick={() => setFilter(f)}
          >
            {f}
            {f === "未读" && unread.length > 0 ? " " + unread.length : ""}
          </Button>
        ))}
      </nav>
      <div>
        {lists[filter].length === 0 ? (
          <p className="py-12 text-center text-body-md text-muted-foreground">{empty[filter]}</p>
        ) : (
          lists[filter].map((post) => (
            <Post
              key={post.id}
              post={post}
              onRead={onRead}
              onArchive={onArchive}
              onEdit={() => setEditing(post)}
            />
          ))
        )}
      </div>
      {editing !== undefined && (
        <Editor
          post={editing}
          onClose={() => setEditing(undefined)}
          onSave={async (draft, id) => {
            await onSave(draft, id);
            if (!id) setFilter("全部");
          }}
        />
      )}
    </Page>
  );
}
