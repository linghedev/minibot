/** 团队资料库的标签页。筛选条件放在地址中，打开原文后返回可继续浏览同一组结果。 */
import {
  tagFields,
  type ContentTag,
  type TagChange,
  type TagLibrary,
  type TagItem,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link, useSearchParams } from "react-router";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogFooter,
  AlertDialogTrigger,
} from "#components/ui/alert-dialog.tsx";
import { Popover, PopoverTrigger, PopoverContent } from "#components/ui/popover.tsx";
import { useFileOpener } from "#components/files/file-card.tsx";
import { fileUrl } from "#lib/files/files.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";

type Change = (body: TagChange) => Promise<unknown>;
const colors = {
  blue: ["蓝色", "bg-brand"],
  green: ["绿色", "bg-success"],
  orange: ["橙色", "bg-attention"],
  red: ["红色", "bg-destructive"],
  gray: ["灰色", "bg-muted-foreground"],
} as const;

function Label({ tag }: { tag: ContentTag }) {
  return (
    <>
      <span className={`size-2.5 shrink-0 rounded-full ${colors[tag.color][1]}`} />
      <span className="truncate">{tag.name}</span>
    </>
  );
}

function Editor({
  tag,
  close,
  onChange,
}: {
  tag: ContentTag | null;
  close: () => void;
  onChange: Change;
}) {
  const [name, setName] = useState(tag?.name ?? "");
  const [color, setColor] = useState<ContentTag["color"]>(tag?.color ?? "blue");
  const [confirm, setConfirm] = useState(false);
  const save = useAction(async () => {
    const reason = schemaProblem(tagFields, { name, color });
    if (reason) throw new Error(reason);
    await onChange(
      tag ? { action: "edit", id: tag.id, name, color } : { action: "create", name, color },
    );
    close();
  });
  const remove = useAction(async () => {
    if (tag) await onChange({ action: "delete", id: tag.id });
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending && !remove.pending) close();
      }}
    >
      <DialogContent>
        <DialogTitle>{tag ? "编辑标签" : "新建标签"}</DialogTitle>
        <DialogDescription>团队所有成员都能使用和修改这个标签。</DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
        >
          <Input
            aria-label="标签名称"
            placeholder="标签名称"
            value={name}
            onChange={(e) => {
              setName(e.target.value);
              save.reset();
            }}
          />
          <div role="group" aria-label="颜色" className="flex flex-wrap gap-2">
            {tagFields.shape.color.options.map((c) => (
              <button
                key={c}
                type="button"
                title={colors[c][0]}
                aria-label={colors[c][0]}
                aria-pressed={color === c}
                className="cursor-pointer rounded-full p-1 ring-foreground aria-pressed:ring-2"
                onClick={() => setColor(c)}
              >
                <span className={`block size-5 rounded-full ${colors[c][1]}`} />
              </button>
            ))}
          </div>
          {save.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {save.error}
            </p>
          )}
          <DialogFooter>
            {tag && (
              <AlertDialog
                open={confirm}
                onOpenChange={(open) => {
                  if (!remove.pending) setConfirm(open);
                }}
              >
                <AlertDialogTrigger asChild>
                  <Button variant="destructive" disabled={save.pending}>
                    删除标签
                  </Button>
                </AlertDialogTrigger>
                <AlertDialogContent>
                  <AlertDialogTitle className="wrap-anywhere">
                    删除「{tag.name}」？
                  </AlertDialogTitle>
                  <AlertDialogDescription>
                    团队所有内容都会移除这个标签。原内容和其他标签都会保留。
                  </AlertDialogDescription>
                  {remove.error && (
                    <p role="alert" className="text-destructive">
                      {remove.error}
                    </p>
                  )}
                  <AlertDialogFooter>
                    <AlertDialogCancel disabled={remove.pending}>取消</AlertDialogCancel>
                    <AlertDialogAction
                      disabled={remove.pending}
                      onClick={(e) => {
                        e.preventDefault();
                        void remove.run();
                      }}
                    >
                      {remove.pending ? "删除中…" : "确认删除"}
                    </AlertDialogAction>
                  </AlertDialogFooter>
                </AlertDialogContent>
              </AlertDialog>
            )}
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "保存中…" : tag ? "保存" : "创建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function FileLink({ item }: { item: Extract<TagItem, { kind: "file" }> }) {
  const opener = useFileOpener(item.file);
  const paths = usePaths();
  const { origin } = item;
  return (
    <div className="flex items-center gap-3">
      {opener.action === "preview" ? (
        <>
          <button
            type="button"
            className="cursor-pointer truncate hover:underline"
            onClick={opener.show}
          >
            {item.title}
          </button>
          {opener.dialog}
        </>
      ) : opener.action === "pdf" ? (
        <a
          className="truncate hover:underline"
          href={fileUrl(item.id, true)}
          target="_blank"
          rel="noopener noreferrer"
        >
          {item.title}
        </a>
      ) : (
        <a className="truncate hover:underline" href={fileUrl(item.id)} download={item.title}>
          {item.title}
        </a>
      )}
      {origin && (
        <Link
          className="shrink-0 text-label-sm text-brand"
          to={
            origin.botId
              ? paths.botMessage(origin.botId, origin.messageId)
              : paths.chatMessage(origin.chatId, origin.messageId)
          }
        >
          原消息
        </Link>
      )}
    </div>
  );
}

function Row({
  item,
  tags,
  onChange,
  create,
}: {
  item: TagItem;
  tags: ContentTag[];
  onChange: Change;
  create: () => void;
}) {
  const paths = usePaths();
  const assign = useAction((id: string) =>
    onChange({
      action: "assign",
      id,
      kind: item.kind,
      target: item.id,
      active: !item.tagIds.includes(id),
    }),
  );
  return (
    <li className="flex flex-wrap items-center gap-2 border-b px-4 py-3 last:border-0">
      <div className="min-w-0 flex-1 basis-44 text-body-md">
        {item.kind === "file" ? (
          <FileLink item={item} />
        ) : (
          <Link
            className="block truncate hover:underline"
            to={
              item.kind === "doc"
                ? paths.doc(item.id)
                : item.botId
                  ? paths.bot(item.botId)
                  : paths.chat(item.id)
            }
          >
            {item.title}
          </Link>
        )}
        <p className="truncate text-label-sm text-muted-foreground">
          {[
            item.kind === "doc"
              ? "文档"
              : item.kind === "chat"
                ? item.botId
                  ? "Bot 对话"
                  : "群聊"
                : item.delivery
                  ? "交付文件"
                  : "消息附件",
            item.source,
          ]
            .filter(Boolean)
            .join(" · ")}
        </p>
      </div>
      {tags
        .filter((tag) => item.tagIds.includes(tag.id))
        .map((tag) => (
          <span
            key={tag.id}
            className="inline-flex max-w-full items-center gap-1.5 rounded-full bg-muted px-2 py-1 text-label-sm"
          >
            <Label tag={tag} />
          </span>
        ))}
      <Popover>
        <PopoverTrigger asChild>
          <Button size="sm" variant="outline" aria-label={`为「${item.title}」设置标签`}>
            {item.tagIds.length ? "改标签" : "加标签"}
          </Button>
        </PopoverTrigger>
        <PopoverContent align="end" className="max-h-72 w-56 overflow-auto">
          {tags.map((tag) => (
            <button
              key={tag.id}
              type="button"
              disabled={assign.pending}
              aria-pressed={item.tagIds.includes(tag.id)}
              className="flex w-full cursor-pointer items-center gap-2 rounded-md px-3 py-2 text-label-md hover:bg-accent aria-pressed:bg-selected"
              onClick={() => void assign.run(tag.id)}
            >
              <Label tag={tag} />
              {item.tagIds.includes(tag.id) && (
                <span className="ml-auto shrink-0 text-label-sm">已选</span>
              )}
            </button>
          ))}
          {assign.error && (
            <p className="text-body-sm text-destructive" role="alert">
              {assign.error}
            </p>
          )}
          {assign.pending && (
            <p role="status" className="p-2 text-label-sm">
              保存中…
            </p>
          )}
          {!tags.length && (
            <Button variant="ghost" onClick={create}>
              新建标签
            </Button>
          )}
        </PopoverContent>
      </Popover>
    </li>
  );
}

/** 多选时取交集，忽略其他成员刚刚删除的标签。 */
export function TagsView({
  library: { tags, items },
  onChange,
}: {
  library: TagLibrary;
  onChange: Change;
}) {
  const [params, setParams] = useSearchParams();
  const [editing, setEditing] = useState<ContentTag | null>();
  const selected = tags.filter((t) => params.getAll("tags").includes(t.id));
  const query = params.get("q") ?? "";
  function filter(ids: string[], q = query) {
    setParams({ tags: ids.length ? ids : [""], ...(q && { q }) }, { replace: true });
  }
  const results = items.filter(
    (item) =>
      selected.every((t) => item.tagIds.includes(t.id)) &&
      [item.title, item.source].join(" ").toLowerCase().includes(query.trim().toLowerCase()),
  );
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="mr-auto text-label-lg">团队标签</h2>
        {selected.length === 1 && (
          <Button variant="ghost" size="sm" onClick={() => setEditing(selected[0])}>
            编辑标签
          </Button>
        )}
        <Button variant="outline" size="sm" onClick={() => setEditing(null)}>
          新建标签
        </Button>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {tags.map((tag) => {
          const active = selected.includes(tag);
          return (
            <Button
              key={tag.id}
              className="max-w-full"
              variant={active ? "default" : "outline"}
              size="sm"
              aria-pressed={active}
              onClick={() =>
                filter(
                  active
                    ? selected.filter((t) => t !== tag).map((t) => t.id)
                    : [...selected.map((t) => t.id), tag.id],
                )
              }
            >
              <Label tag={tag} />
            </Button>
          );
        })}
        {!tags.length && (
          <p className="text-body-sm text-muted-foreground">
            还没有标签。新建后就能给下面的内容分类。
          </p>
        )}
        {!!selected.length && (
          <Button size="sm" variant="ghost" onClick={() => filter([])}>
            清空筛选
          </Button>
        )}
      </div>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p role="status" className="text-label-md text-muted-foreground">
          {selected.length > 1 ? "同时包含所选标签 · " : ""}
          {results.length} 项内容
        </p>
        <Input
          type="search"
          className="@xl:w-72"
          aria-label="搜索内容"
          placeholder="搜索对话、文档或文件"
          value={query}
          onChange={(e) =>
            filter(
              selected.map((t) => t.id),
              e.target.value,
            )
          }
        />
      </div>
      {results.length ? (
        <ul className="rounded-lg border bg-card">
          {results.map((item) => (
            <Row
              key={item.kind + item.id}
              item={item}
              tags={tags}
              onChange={onChange}
              create={() => setEditing(null)}
            />
          ))}
        </ul>
      ) : (
        <p className="py-10 text-center text-body-sm text-muted-foreground">
          {!items.length
            ? "还没有可分类的内容"
            : selected.length
              ? "没有符合条件的内容，清空筛选后可添加标签"
              : "没有符合条件的内容"}
        </p>
      )}
      {editing !== undefined && (
        <Editor tag={editing} close={() => setEditing(undefined)} onChange={onChange} />
      )}
    </div>
  );
}
