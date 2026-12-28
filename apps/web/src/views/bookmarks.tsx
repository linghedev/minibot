/** 团队书签列表。搜索和分类可以叠加，原消息链接根据对话类型定位。 */
import type { Bookmark, BookmarkBody } from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { BookmarkDialog } from "#components/bookmark-dialog.tsx";
import { Page, EmptyState, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input } from "#components/ui/input.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

/** 分类按首次出现的顺序列出，空字符串只用于筛选未分类书签。 */
export function bookmarkCategories(items: Bookmark[]) {
  return [...new Set(items.map((item) => item.category).filter(Boolean))];
}

/** 编辑保留原消息，删除前说明影响范围。 */
export function BookmarksView({
  items,
  onSave,
  onRemove,
}: {
  items: Bookmark[];
  onSave: (body: BookmarkBody, id?: string) => Promise<void>;
  onRemove: (id: string) => Promise<void>;
}) {
  const paths = usePaths();
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<string>();
  const [editor, setEditor] = useState<Bookmark | "new">();
  const [deleting, setDeleting] = useState<Bookmark>();
  const remove = useAction(onRemove);
  const categories = bookmarkCategories(items);
  const options = items.some((item) => !item.category) ? [...categories, ""] : categories;
  const selected = filter !== undefined && options.includes(filter) ? filter : undefined;
  const q = search.trim().toLowerCase();
  const visible = items.filter(
    (item) =>
      (selected === undefined || item.category === selected) &&
      [item.title, item.description, item.url].some((s) => s.toLowerCase().includes(q)),
  );
  return (
    <Page
      narrow
      title="书签"
      actions={
        <Button onClick={() => setEditor("new")}>
          <Icon name="plus" />
          新增书签
        </Button>
      }
    >
      <div className="grid min-w-0 gap-4">
        <Input
          type="search"
          aria-label="搜索书签"
          placeholder="搜索标题、说明或网址"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        {options.length > 0 && (
          <div role="group" aria-label="按分类筛选" className="flex flex-wrap gap-2">
            {[undefined, ...options].map((c) => (
              <button
                key={c === undefined ? "all" : "category-" + c}
                className="cursor-pointer rounded-full bg-muted px-3 py-1.5 text-label-md wrap-anywhere text-muted-foreground hover:bg-accent aria-pressed:bg-primary aria-pressed:text-primary-foreground"
                aria-pressed={c === selected}
                onClick={() => setFilter(c)}
              >
                {c === undefined ? "全部" : c || "未分类"}
              </button>
            ))}
          </div>
        )}
        {visible.length === 0 ? (
          <EmptyState
            botId={PLACEHOLDER_BOT_ID}
            title={items.length ? "没有匹配的书签" : "还没有团队书签"}
          >
            {items.length ? (
              <Button
                variant="outline"
                onClick={() => {
                  setFilter(undefined);
                  setSearch("");
                }}
              >
                清除筛选
              </Button>
            ) : (
              "添加常用网址，或从消息的更多操作里保存链接。"
            )}
          </EmptyState>
        ) : (
          <ul className="min-w-0 divide-y">
            {visible.map((item) => {
              const source = item.source;
              return (
                <li key={item.id} className="flex items-start gap-3 py-4">
                  <div className="min-w-0 flex-1">
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="group block"
                      title={item.url}
                    >
                      <span className="text-title wrap-anywhere group-hover:underline">
                        {item.title}
                      </span>
                      <span className="mt-1 block truncate text-body-sm text-brand">
                        {item.url}
                      </span>
                    </a>
                    {item.description && (
                      <p className="mt-2 text-body-sm whitespace-pre-wrap wrap-anywhere">
                        {item.description}
                      </p>
                    )}
                    {(item.category || source) && (
                      <div className="mt-2 flex flex-wrap items-center gap-3 text-label-sm text-muted-foreground">
                        {item.category && (
                          <span className="rounded-md bg-muted px-2 py-1 wrap-anywhere">
                            {item.category}
                          </span>
                        )}
                        {source && (
                          <Link
                            className="hover:underline"
                            to={
                              source.botId
                                ? paths.botMessage(source.botId, source.messageId)
                                : paths.chatMessage(source.chatId, source.messageId)
                            }
                          >
                            查看原消息
                          </Link>
                        )}
                      </div>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    title="编辑"
                    aria-label={"编辑" + item.title}
                    onClick={() => setEditor(item)}
                  >
                    <Icon name="edit" />
                  </Button>
                  <Button
                    variant="destructive"
                    size="icon-sm"
                    title="删除"
                    aria-label={"删除" + item.title}
                    onClick={() => {
                      remove.reset();
                      setDeleting(item);
                    }}
                  >
                    <Icon name="trash" />
                  </Button>
                </li>
              );
            })}
          </ul>
        )}
      </div>
      {editor && (
        <BookmarkDialog
          initial={editor === "new" ? { category: selected ?? "" } : editor}
          editing={editor !== "new"}
          categories={categories}
          onClose={() => setEditor(undefined)}
          onSave={async (body) => {
            await onSave(body, editor === "new" ? undefined : editor.id);
            setSearch("");
            setFilter(undefined);
          }}
        />
      )}
      {deleting && (
        <Dialog
          open
          onOpenChange={(open) => {
            if (!open && !remove.pending) setDeleting(undefined);
          }}
        >
          <DialogContent>
            <DialogTitle>删除书签？</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              「{deleting.title}」将从所有成员的书签中移除。原消息会保留。
            </DialogDescription>
            {remove.error && (
              <p role="alert" className="text-destructive">
                {remove.error}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="ghost"
                disabled={remove.pending}
                onClick={() => setDeleting(undefined)}
              >
                取消
              </Button>
              <Button
                variant="destructive-soft"
                disabled={remove.pending}
                onClick={async () => {
                  if (await remove.run(deleting.id)) setDeleting(undefined);
                }}
              >
                {remove.pending ? "删除中…" : "删除"}
              </Button>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      )}
    </Page>
  );
}
