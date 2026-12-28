/** 个人收件箱。稍后处理的事项保留在独立列表，回复和归档可以分别操作。 */
import { sendMessageBodySchema, type InboxItem } from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Textarea } from "#components/ui/input.tsx";
import { randomId } from "#lib/id.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";

type Actions = {
  onMark: (item: InboxItem, status: InboxItem["status"]) => Promise<void>;
  onReply: (item: InboxItem, text: string, clientMessageId: string) => Promise<void>;
};
const states = { pending: "待处理", later: "稍后处理", done: "已处理" };
const kinds = { all: "全部类型", mention: "@我", draft: "技能草案" };

function Item({ item, onMark, onReply }: Actions & { item: InboxItem }) {
  const paths = usePaths();
  const [reply, setReply] = useState(false);
  const [text, setText] = useState("");
  const [request, setRequest] = useState(randomId);
  const mark = useAction((status: InboxItem["status"]) => onMark(item, status));
  const send = useAction(async () => {
    const problem = schemaProblem(sendMessageBodySchema, { text });
    if (problem) throw new Error(problem);
    await onReply(item, text, request);
    setReply(false);
    setText("");
    setRequest(randomId());
  });
  const busy = mark.pending || send.pending;
  return (
    <li className="py-4">
      <Link
        className="block space-y-2 rounded-md hover:bg-accent p-2"
        to={
          item.botId
            ? paths.botMessage(item.botId, item.messageId)
            : paths.chatMessage(item.chatId, item.messageId)
        }
      >
        <div className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <span className="shrink-0 rounded-full bg-muted px-2 py-0.5 text-label-md">
            {kinds[item.kind]}
          </span>
          <span className="truncate font-medium text-foreground">{item.author}</span>
          <span className="truncate">{item.chatName}</span>
          <time dateTime={new Date(item.createdAt).toISOString()} className="ml-auto shrink-0">
            {formatTime(item.createdAt)}
          </time>
        </div>
        <p className="line-clamp-3 text-body-md wrap-anywhere">{item.summary}</p>
      </Link>
      <div className="flex flex-wrap items-center gap-1 px-2 pt-1">
        {send.done && (
          <span role="status" className="text-body-sm text-muted-foreground">
            已回复
          </span>
        )}
        {!reply && (
          <Button
            size="sm"
            variant="outline"
            disabled={busy}
            onClick={() => {
              send.reset();
              setReply(true);
            }}
          >
            回复
          </Button>
        )}
        {!item.resolved &&
          !reply &&
          (Object.keys(states) as InboxItem["status"][])
            .filter((s) => s !== item.status)
            .map((s) => (
              <Button
                key={s}
                size="sm"
                variant="ghost"
                disabled={busy}
                onClick={() => void mark.run(s)}
              >
                {s === "pending" ? "移回待处理" : s === "done" ? "标记已处理" : states[s]}
              </Button>
            ))}
        {mark.pending && "正在更新…"}
      </div>
      {reply && (
        <form
          className="space-y-2 p-2"
          onSubmit={(e) => {
            e.preventDefault();
            void send.run();
          }}
        >
          <Textarea
            aria-label="回复内容"
            placeholder={`回复到「${item.chatName}」`}
            value={text}
            disabled={busy}
            onChange={(e) => {
              setText(e.target.value);
              setRequest(randomId());
              send.reset();
            }}
          />
          <div className="flex justify-end gap-2">
            <Button
              variant="ghost"
              disabled={busy}
              onClick={() => {
                setReply(false);
                send.reset();
              }}
            >
              取消
            </Button>
            <Button type="submit" disabled={busy}>
              {send.pending ? "发送中…" : "发送回复"}
            </Button>
          </div>
        </form>
      )}
      {(send.error || mark.error) && (
        <p role="alert" className="px-2 text-body-sm text-destructive">
          {send.error || mark.error}
        </p>
      )}
    </li>
  );
}

/** 侧栏和标题都统计尚未处理的总数，分组数字跟随类型筛选。 */
export function InboxView({ items, ...actions }: Actions & { items: InboxItem[] }) {
  const [state, setState] = useState<InboxItem["status"]>("pending");
  const [kind, setKind] = useState<keyof typeof kinds>("all");
  const filtered = items.filter((i) => kind === "all" || kind === i.kind);
  const visible = filtered.filter((i) => i.status === state);
  return (
    <Page
      narrow
      title="待我处理"
      description={`${items.filter((i) => i.status !== "done").length} 项未处理`}
    >
      <div className="space-y-3">
        <div className="flex flex-wrap gap-1" role="group" aria-label="处理状态">
          {(Object.keys(states) as InboxItem["status"][]).map((s) => (
            <Button
              size="sm"
              key={s}
              aria-pressed={state === s}
              variant={state === s ? "default" : "ghost"}
              onClick={() => setState(s)}
            >
              {states[s]} {filtered.filter((i) => i.status === s).length}
            </Button>
          ))}
        </div>
        <div className="flex gap-1" role="group" aria-label="事项类型">
          {(Object.keys(kinds) as (keyof typeof kinds)[]).map((k) => (
            <Button
              size="sm"
              key={k}
              aria-pressed={kind === k}
              variant={kind === k ? "outline-muted" : "ghost"}
              onClick={() => setKind(k)}
            >
              {kinds[k]}
            </Button>
          ))}
        </div>
      </div>
      {visible.length ? (
        <ul className="divide-y border-y">
          {visible.map((item) => (
            <Item key={item.id} item={item} {...actions} />
          ))}
        </ul>
      ) : (
        <p className="border-t py-12 text-center text-body-sm text-muted-foreground">
          {items.length
            ? "此筛选条件下暂无事项"
            : "对话中 @ 你的消息和等你确认的技能草案会出现在这里"}
        </p>
      )}
    </Page>
  );
}
