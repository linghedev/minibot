/** 标记列表按原文类型和用途筛选，团队分享只向创建者提供管理操作。 */
import { useContext, useState } from "react";
import type { SavedItem } from "@minibot/protocol/api";
import { Link } from "react-router";
import { MarksContext, SaveButton } from "#components/save-button.tsx";
import { Button } from "#components/ui/button.tsx";
import { Page, Loading, LoadError } from "#components/layout/layout.tsx";
import { usePaths } from "#lib/paths.ts";
import { docEntry } from "#lib/docs/history.ts";
import { fileUrl } from "#lib/files/files.ts";
import { useAction } from "#lib/use-action.ts";
const kinds = { all: "全部", message: "消息", doc: "文档", file: "产物", task: "待办" };
const modes = { later: "稍后处理", private: "个人收藏", team: "团队收藏" };
function Original({ item }: { item: SavedItem }) {
  const paths = usePaths();
  const { target, title, botId, chatId, messageId } = item;
  const style =
    "line-clamp-2 text-body-md font-medium wrap-anywhere hover:text-brand hover:underline";
  if (target.kind === "doc" || target.kind === "task")
    return (
      <Link
        className={style}
        state={docEntry}
        to={target.kind === "task" ? paths.task(target) : paths.doc(target.id, target.seq)}
      >
        {title}
      </Link>
    );
  const to =
    messageId &&
    (botId ? paths.botMessage(botId, messageId) : chatId && paths.chatMessage(chatId, messageId));
  if (target.kind === "file")
    return (
      <div className="flex items-center gap-3">
        <a className={style} href={fileUrl(target.id, true)} target="_blank" rel="noreferrer">
          {title}
        </a>
        {to && (
          <Link className="shrink-0 text-label-md text-brand" to={to}>
            交付消息
          </Link>
        )}
      </div>
    );
  return to ? (
    <Link className={style} to={to}>
      {title}
    </Link>
  ) : (
    title
  );
}
function Row({ item }: { item: SavedItem }) {
  const marks = useContext(MarksContext)!;
  const mine = item.ownerId === marks.member;
  const action = useAction(() => marks.change(item.id, !item.done));
  return (
    <li className="flex flex-wrap items-center justify-between gap-3 py-4">
      <div className="min-w-0 flex-1 basis-72 space-y-1.5">
        <div className="flex flex-wrap gap-x-2 text-label-sm text-muted-foreground">
          <span className="text-brand">{modes[item.mode]}</span>
          {!mine && <span>{item.owner} 分享</span>}
          <span className="truncate">
            {kinds[item.target.kind]} · {item.source}
          </span>
          <time>
            {new Date(item.createdAt).toLocaleString("zh-CN", {
              dateStyle: "medium",
              timeStyle: "short",
            })}
          </time>
        </div>
        <Original item={item} />
        {item.note && (
          <p className="border-l-2 pl-2 text-body-sm wrap-anywhere text-muted-foreground">
            {item.note}
          </p>
        )}
      </div>
      <div className="flex items-center gap-1 text-label-md text-muted-foreground">
        <span>{item.done ? "已处理" : "未处理"}</span>
        {mine && (
          <>
            <SaveButton target={item.target} edit />
            <Button
              size="sm"
              variant="outline"
              disabled={action.pending}
              onClick={() => void action.run()}
            >
              {action.pending ? "更新中…" : item.done ? "恢复未处理" : "标为已处理"}
            </Button>
          </>
        )}
      </div>
      {action.error && (
        <p role="alert" className="w-full text-body-sm text-destructive">
          {action.error}
        </p>
      )}
    </li>
  );
}
/** 筛选仅影响显示，已处理的标记仍可返回原文。 */
export function SavedView() {
  const marks = useContext(MarksContext)!;
  const [kind, filter] = useState("all");
  const [mode, scope] = useState("all");
  const items = marks.items.filter(
    (i) => (kind === "all" || i.target.kind === kind) && (mode === "all" || i.mode === mode),
  );
  return (
    <Page title="稍后处理" narrow>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1">
          {Object.entries(kinds).map(([key, label]) => (
            <Button
              key={key}
              size="sm"
              variant={kind === key ? "default" : "ghost"}
              aria-pressed={kind === key}
              onClick={() => filter(key)}
            >
              {label}
            </Button>
          ))}
        </div>
        <select
          aria-label="标记类型"
          className="rounded-md border bg-background px-2 py-1 text-label-md"
          value={mode}
          onChange={(e) => scope(e.target.value)}
        >
          <option value="all">全部标记</option>
          {Object.entries(modes).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </div>
      {marks.loading ? (
        <Loading />
      ) : marks.error ? (
        <LoadError what="标记" error={marks.error} onRetry={marks.retry} />
      ) : items.length ? (
        <ul className="divide-y border-t">
          {items.map((item) => (
            <Row key={item.id} item={item} />
          ))}
        </ul>
      ) : (
        <p className="py-12 text-center text-body-md text-muted-foreground">
          {marks.items.length
            ? "没有符合条件的标记"
            : "点击消息、文档、产物或待办旁的时钟，就能在这里找到它。"}
        </p>
      )}
    </Page>
  );
}
