/** 对话中的文件与链接。弹窗打开时才整理消息，跳转沿用聊天区的跨页定位和高亮。 */
import type { Message } from "@minibot/protocol/api";
import { useMemo, useState } from "react";
import { Link } from "react-router";
import { FileCard } from "#components/files/file-card.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogTitle, DialogTrigger } from "#components/ui/dialog.tsx";
import { Input } from "#components/ui/input.tsx";
import { chatResources, filterResources, type ChatResource } from "#lib/chats/resources.ts";
import { fileAction, splitName } from "#lib/files/files.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import type { OlderMessages } from "./chat-pane.tsx";
import type { ConversationDirectory } from "./conversation.tsx";

type Props = {
  messages: readonly Message[];
  dir: ConversationDirectory;
  chatId: string;
  botId?: string;
  history?: OlderMessages["history"];
};

const filters = [
  ["all", "全部"],
  ["file", "文件"],
  ["link", "链接"],
] as const;

function Resource({ item }: { item: ChatResource }) {
  if (item.kind === "link")
    return (
      <a
        href={item.url}
        target="_blank"
        rel="noopener noreferrer"
        title={item.url}
        className="flex min-w-0 items-center gap-3 rounded-lg border p-3 hover:bg-accent"
      >
        <span className="flex size-8 shrink-0 items-center justify-center rounded-sm bg-muted text-brand">
          <Icon name="link" />
        </span>
        <span className="min-w-0">
          <span className="block truncate text-label-lg">{item.name}</span>
          <span className="block truncate text-label-sm text-brand">{item.url}</span>
        </span>
      </a>
    );
  const { file, removed } = item;
  const type = splitName(file.name).ext.slice(1).toUpperCase() || file.mime;
  const action = fileAction(file);
  return (
    <FileCard
      compact
      className="max-w-none"
      file={file}
      removed={removed}
      note={action === "download" ? type + " · 仅支持下载" : type}
    />
  );
}

function Results({ messages, dir, chatId, botId, history, close }: Props & { close: () => void }) {
  const paths = usePaths();
  const [kind, setKind] = useState<"all" | ChatResource["kind"]>("all");
  const [query, setQuery] = useState("");
  const archive = history?.items;
  const items = useMemo(() => {
    const recent = chatResources(messages);
    if (!archive?.length) return recent;
    const loaded = new Set(messages.map((m) => m.id));
    return recent.concat(archive.filter((item) => !loaded.has(item.source.id)));
  }, [messages, archive]);
  const matches = filterResources(items, kind, query);
  return (
    <>
      <Input
        type="search"
        aria-label="搜索名称或网址"
        placeholder="搜索名称或网址"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      <div className="flex items-center gap-1">
        {filters.map(([key, label]) => (
          <Button
            key={key}
            size="sm"
            variant={kind === key ? "default" : "ghost"}
            aria-pressed={kind === key}
            onClick={() => setKind(key)}
          >
            {label}
          </Button>
        ))}
        <span role="status" className="ml-auto text-label-sm text-muted-foreground">
          {history?.loading ? "正在查找更早的消息" : matches.length + " 项"}
        </span>
      </div>
      {history?.error && (
        <div className="text-body-sm text-destructive">
          更早的消息没取到：{history.error}
          <Button size="sm" variant="outline" onClick={history.retry}>
            重试
          </Button>
        </div>
      )}
      <div key={kind + ":" + query} className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
        {!matches.length && !history?.loading && !history?.error && (
          <div className="flex h-full flex-col items-center justify-center gap-3 text-body-sm text-muted-foreground">
            <Icon name="link" />
            {items.length === 0
              ? "这个对话里还没有文件或链接"
              : query.trim()
                ? "没有匹配的结果"
                : kind === "file"
                  ? "这个对话里还没有文件"
                  : "这个对话里还没有链接"}
            {items.length > 0 && (
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setQuery("");
                  setKind("all");
                }}
              >
                查看全部
              </Button>
            )}
          </div>
        )}
        <ul className="space-y-5">
          {matches.map((item) => {
            const { author, id, createdAt, summary } = item.source;
            const name =
              author.kind === "member"
                ? (dir.members.get(author.id)?.name ?? "已离开的成员")
                : author.kind === "bot"
                  ? (dir.bots.get(author.id)?.name ?? "已删除的 Bot")
                  : author.name;
            return (
              <li
                key={id + ":" + (item.kind === "file" ? item.file.id : item.url)}
                className="space-y-1.5"
              >
                <Resource item={item} />
                <Link
                  to={botId ? paths.botMessage(botId, id) : paths.chatMessage(chatId, id)}
                  onClick={close}
                  title={summary}
                  className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-label-sm text-muted-foreground hover:text-brand"
                >
                  <span className="max-w-24 truncate font-medium">{name}</span>
                  <time className="shrink-0" dateTime={new Date(createdAt).toISOString()}>
                    {formatTime(createdAt)}
                  </time>
                  <span className="order-last w-full truncate sm:order-none sm:w-auto sm:min-w-0 sm:flex-1">
                    {summary}
                  </span>
                  <span className="ml-auto shrink-0 text-brand">查看原消息</span>
                </Link>
              </li>
            );
          })}
        </ul>
      </div>
    </>
  );
}

/** 设计稿直接使用传入的全部消息，正式对话另由 history 补齐未加载的部分。 */
export function ChatResources(props: Props) {
  const [open, setOpen] = useState(false);
  function change(show: boolean) {
    setOpen(show);
    props.history?.open(show);
  }
  return (
    <Dialog open={open} onOpenChange={change}>
      <DialogTrigger asChild>
        <Button variant="ghost" size="sm" title="文件与链接" aria-label="文件与链接">
          <Icon name="link" />
          <span>文件与链接</span>
        </Button>
      </DialogTrigger>
      <DialogContent
        aria-describedby={undefined}
        className="flex h-[min(80dvh,42rem)] max-w-xl flex-col gap-3 p-4 sm:p-6"
      >
        <DialogTitle>文件与链接</DialogTitle>
        <Results {...props} close={() => change(false)} />
      </DialogContent>
    </Dialog>
  );
}
