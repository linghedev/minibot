/** 对话中的群来源、回执详情和往来抽屉。回群必须选中原消息并确认，不改变主输入框的发送目标。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  imLabel,
  imReplySchema,
  eventOnly,
  type ImHistory,
  type ImReceipt,
  type Message,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { ImMark } from "#components/graphics/im-mark.tsx";
import { cn } from "#lib/utils.ts";
import { Sheet, SheetContent } from "#components/ui/sheet.tsx";
import { Button } from "#components/ui/button.tsx";
import { Textarea, FieldHint } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { schemaProblem } from "#lib/form.ts";
import { deliverySummary } from "./im-messages.logic.ts";

/** 按网页消息编号分组，网页重跑不会覆盖之前的回执。 */
export type ImConversation = {
  receipts: ReadonlyMap<string, ImReceipt[]>;
  open: (message: Message) => void;
  retry: (id: string) => Promise<void>;
};

/** 点击来源只打开往来记录。 */
export function ImOrigin({ message, im }: { message: Message; im: ImConversation | undefined }) {
  if (!message.source) return null;
  const label = imLabel(message.source);
  if (!im) return <span>{label}</span>;
  return (
    <button
      type="button"
      title={label}
      aria-label={label + "，查看往来"}
      className="inline-flex min-w-0 max-w-full cursor-pointer items-center gap-1 rounded-md px-1 py-0.5 text-left hover:bg-accent hover:text-foreground"
      onClick={() => im.open(message)}
    >
      <ImMark platform={message.source.platform} size="message" />
      <span className="truncate">{label}</span>
      <Icon name="chevron-right" className="shrink-0" />
    </button>
  );
}

const states = {
  queued: "发送中",
  sending: "发送中",
  sent: "已发送",
  failed: "发送失败",
  retry: "发送失败，正在重试",
  cancelled: "已取消发送",
  unknown: "送达未知",
};

function Receipt({ row, im }: { row: ImReceipt; im: ImConversation }) {
  const [confirm, ask] = useState(false);
  const retry = useAction(() => im.retry(row.id));
  return (
    <div className="space-y-1 rounded-lg bg-muted px-3 py-2.5 wrap-anywhere">
      <p>
        {imLabel(row.place)} · {states[row.state]} · {formatTime(row.time)}
      </p>
      <p className="text-body-sm whitespace-pre-wrap break-words text-foreground">
        {row.file ? "文件 · " + row.file : row.text}
      </p>
      {row.reason && <p>{row.reason}</p>}
      {(row.state === "failed" || row.state === "unknown") &&
        (confirm ? (
          <div className="space-y-1">
            <p>
              {row.state === "unknown"
                ? "平台可能已收到这条消息。再次发送可能产生重复。"
                : "按原目标补发这条内容。"}
            </p>
            <Button size="sm" disabled={retry.pending} onClick={() => void retry.run()}>
              {retry.pending ? "正在补发" : "确认补发"}
            </Button>
            <Button variant="ghost" size="sm" disabled={retry.pending} onClick={() => ask(false)}>
              取消
            </Button>
            {retry.error && <FieldHint error>{retry.error}</FieldHint>}
          </div>
        ) : (
          <button type="button" className="text-brand hover:underline" onClick={() => ask(true)}>
            补发
          </button>
        ))}
    </div>
  );
}

/** 详情只使用实际排队的内容，私有工具调用和网页回复不会填进发送记录。 */
export function ImReceipts({ id, im }: { id: string; im: ImConversation }) {
  const records = im.receipts.get(id);
  if (!records?.length) return null;
  const sent = records.every((r) => r.state === "sent");
  const summary = deliverySummary(records);
  return (
    <details className="group/receipt max-w-full space-y-2 text-label-sm text-muted-foreground">
      <summary
        aria-label={summary}
        title={summary}
        className="flex w-fit max-w-full cursor-pointer list-none items-center gap-1 rounded-sm px-1 py-0.5 hover:text-foreground [&::-webkit-details-marker]:hidden"
      >
        {sent ? <Icon name="check" className="shrink-0 text-success" /> : null}
        <span
          className={cn(
            "wrap-anywhere",
            records.some((r) => r.state === "failed" || r.state === "unknown") && "text-attention",
          )}
        >
          {deliverySummary(records, true)}
        </span>
        <Icon name="chevron-down" className="shrink-0 group-open/receipt:rotate-180" />
      </summary>
      {records.map((r) => (
        <Receipt key={r.id} row={r} im={im} />
      ))}
    </details>
  );
}

type Reply = (id: string, text: string, requestId: string) => Promise<void>;
function ReplyBox({ entry, send, cancel }: { entry: ImHistory; send: Reply; cancel: () => void }) {
  const [text, setText] = useState("");
  const [requestId, review] = useState<string>();
  const submit = useAction(async () => {
    if (requestId && entry.messageId) await send(entry.messageId, text, requestId);
  });
  if (submit.done)
    return (
      <div className="border-t p-4 text-body-sm">
        已加入发送队列，可在记录中查看结果。{" "}
        <Button size="sm" variant="ghost" onClick={cancel}>
          关闭
        </Button>
      </div>
    );
  const problem = schemaProblem(imReplySchema.shape.text, text);
  return (
    <div className="max-h-[58dvh] shrink-0 space-y-3 overflow-y-auto border-t bg-card p-5 text-body-sm">
      <div className="flex items-center gap-2">
        <ImMark platform={entry.source.platform} size="list" />
        <h3 className="text-headline-sm wrap-anywhere">
          {requestId ? "确认发到" : "回复"}
          {imLabel(entry.source)}
        </h3>
      </div>
      <p className="line-clamp-2 border-l-2 pl-3 text-label-md wrap-anywhere text-muted-foreground">
        {entry.sender} · {entry.text}
      </p>
      {requestId ? (
        <p className="rounded-lg bg-muted p-3 whitespace-pre-wrap wrap-anywhere">{text}</p>
      ) : (
        <Textarea
          aria-label="回群内容"
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder="输入将发到原群的内容"
        />
      )}
      {text && problem && <FieldHint error>{problem}</FieldHint>}
      {submit.error && <FieldHint error>{submit.error}</FieldHint>}
      <div className="flex flex-row-reverse gap-2">
        {requestId ? (
          <Button size="sm" disabled={submit.pending} onClick={() => void submit.run()}>
            {submit.pending ? "提交中" : "确认发到原群"}
          </Button>
        ) : (
          <Button size="sm" disabled={!!problem} onClick={() => review(crypto.randomUUID())}>
            核对回复
          </Button>
        )}
        <Button
          variant="ghost"
          size="sm"
          disabled={submit.pending}
          onClick={() => (requestId ? review(undefined) : cancel())}
        >
          {requestId ? "修改" : "取消"}
        </Button>
      </div>
    </div>
  );
}

/** 话题只筛选记录，回群目标由选中的那条原消息决定。 */
export function ImHistorySheet({
  botId,
  message,
  rows,
  error,
  reload,
  close,
  send,
  now,
}: {
  botId: string;
  message: Message;
  rows: ImHistory[] | undefined;
  error: string | undefined;
  reload: () => void;
  close: () => void;
  send: Reply;
  now: number;
}) {
  const paths = usePaths();
  const [topic, filter] = useState("");
  const [entry, reply] = useState<ImHistory>();
  if (!message.source) return null;
  const title = imLabel({ ...message.source, topic: "" });
  const tabs = new Map(
    rows?.filter((r) => r.source.topic).map((r) => [r.source.placeId, r.source.topic]),
  );
  const list = rows?.filter((r) => !topic || r.source.placeId === topic);
  return (
    <Sheet
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <SheetContent side="right" title={title}>
        <div className="flex items-center gap-3 p-5">
          <ImMark platform={message.source.platform} size="account" />
          <div className="min-w-0 flex-1">
            <h2 className="text-headline-md wrap-anywhere">{title}</h2>
            <p className="mt-0.5 text-label-md text-muted-foreground">只显示与这个 Bot 的往来</p>
          </div>
          <Button size="icon" variant="ghost" onClick={close} aria-label="关闭往来记录">
            <Icon name="close" />
          </Button>
        </div>
        {tabs.size > 0 && (
          <div className="flex shrink-0 gap-1.5 overflow-x-auto border-b px-5 pb-4">
            {[["", "全部"], ...tabs].map(([id, name]) => (
              <Button
                key={id}
                size="sm"
                variant={topic === id ? "default" : "ghost"}
                aria-pressed={topic === id}
                onClick={() => {
                  filter(id ?? "");
                  reply(undefined);
                }}
              >
                {name}
              </Button>
            ))}
          </div>
        )}
        <div className="min-h-0 flex-1 space-y-6 overflow-y-auto p-5 text-body-sm">
          {error ? (
            <div>
              <FieldHint error>{error}</FieldHint>
              <Button variant="ghost" size="sm" onClick={reload}>
                重试
              </Button>
            </div>
          ) : !list ? (
            "正在读取往来记录"
          ) : !list.length ? (
            "还没有往来记录"
          ) : (
            list.map((r) => (
              <article
                key={r.id}
                className={cn("flex flex-col gap-1.5", r.receipt ? "items-end" : "items-start")}
              >
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1 px-1 text-label-sm wrap-anywhere text-muted-foreground">
                  <span className="font-medium text-foreground">{r.sender}</span>
                  {!topic && r.source.topic && <span>{r.source.topic}</span>}
                  <span>{formatTime(r.time, now)}</span>
                </div>
                <p
                  className={cn(
                    "max-w-[90%] rounded-bubble px-3.5 py-2 text-body-md wrap-anywhere whitespace-pre-wrap",
                    r.receipt ? "bg-primary text-primary-foreground" : "bg-bubble",
                  )}
                >
                  {r.text}
                </p>
                <div className="flex flex-wrap items-center gap-2 text-label-sm text-muted-foreground">
                  {r.receipt && (
                    <span className="flex items-center gap-1">
                      {r.receipt.state === "sent" && <Icon name="check" className="text-success" />}
                      {states[r.receipt.state]}
                    </span>
                  )}
                  {r.messageId &&
                    !r.receipt &&
                    r.source.group &&
                    !eventOnly(r.source.platform) &&
                    !entry && (
                      <Button variant="outline" size="sm" onClick={() => reply(r)}>
                        让 Bot 回复原群
                      </Button>
                    )}
                  {r.messageId && (
                    <Link
                      className="inline-flex items-center gap-0.5 rounded-sm p-1 hover:text-foreground"
                      to={paths.botMessage(botId, r.messageId)}
                      onClick={close}
                    >
                      回到对话
                      <Icon name="chevron-right" />
                    </Link>
                  )}
                </div>
              </article>
            ))
          )}
        </div>
        {entry && (
          <ReplyBox key={entry.id} entry={entry} send={send} cancel={() => reply(undefined)} />
        )}
      </SheetContent>
    </Sheet>
  );
}
