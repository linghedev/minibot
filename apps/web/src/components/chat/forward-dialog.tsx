/** 从当前团队的对话列表选目标，预览和服务端共用可转发内容的筛选规则。 */
import {
  forwardContent,
  forwardMessageBodySchema,
  messageText,
  type Chat,
  type ForwardMessageBody,
  type Message,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import type { ConversationDirectory } from "./conversation.tsx";

/** 转发返回每个目标的新消息，供成员直接跳转查看。 */
export type Forwarding = {
  chats: Chat[] | undefined;
  error: string | undefined;
  retry: () => void;
  send: (request: { id: string; body: ForwardMessageBody }) => Promise<Message[]>;
};

/** 失败时保留选择和说明，发送期间禁止重复提交。 */
export function ForwardDialog({
  message,
  dir,
  forwarding,
  close,
}: {
  message: Message;
  dir: ConversationDirectory;
  forwarding: Forwarding;
  close: () => void;
}) {
  const paths = usePaths();
  const [chatIds, select] = useState<string[]>([]);
  const [query, search] = useState("");
  const [note, describe] = useState("");
  const [sent, setSent] = useState<Message[]>([]);
  const { chats, error, retry, send } = forwarding;
  const name = (chat: Chat) => (chat.kind === "group" ? chat.name : dir.bots.get(chat.botId)?.name);
  const targets = chats?.filter((c) => c.id !== message.chatId);
  const visible = targets?.filter((c) =>
    name(c)?.toLowerCase().includes(query.trim().toLowerCase()),
  );
  const body = { chatIds, note };
  const problem = chatIds.some((id) => !targets?.some((c) => c.id === id))
    ? "目标已失效或无权转发，请重新选择"
    : schemaProblem(forwardMessageBodySchema, body);
  const action = useAction(async () => setSent(await send({ id: message.id, body })));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent showCloseButton={!action.pending} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{action.done ? "已转发" : "转发消息"}</DialogTitle>
          <DialogDescription>
            {action.done ? "选择对话查看转发的消息。" : "可多选。只发送到团队内，不会唤醒 Bot。"}
          </DialogDescription>
        </DialogHeader>
        {action.done ? (
          <div className="grid gap-1">
            {sent.map((m) => {
              const chat = chats?.find((c) => c.id === m.chatId);
              return (
                <Link
                  key={m.id}
                  onClick={close}
                  className="truncate rounded-md px-3 py-2 text-body-md hover:bg-accent"
                  to={
                    chat?.kind === "bot"
                      ? paths.botMessage(chat.botId, m.id)
                      : paths.chatMessage(m.chatId, m.id)
                  }
                >
                  {chat ? name(chat) : "查看消息"}
                </Link>
              );
            })}
          </div>
        ) : (
          <>
            <div className="max-h-32 overflow-auto rounded-md bg-muted px-3 py-2 text-body-sm whitespace-pre-wrap wrap-anywhere">
              {messageText(forwardContent(message))}
            </div>
            <div className="grid gap-2">
              <Input
                type="search"
                placeholder="搜索 Bot 或群聊"
                aria-label="搜索 Bot 或群聊"
                value={query}
                onChange={(e) => search(e.target.value)}
              />
              <div className="max-h-52 overflow-auto text-body-sm">
                {error ? (
                  <div role="alert">
                    {error}
                    <Button variant="ghost" onClick={() => retry()}>
                      重试
                    </Button>
                  </div>
                ) : !visible ? (
                  "正在加载…"
                ) : !targets?.length ? (
                  "没有其他可转发的对话"
                ) : !visible.length ? (
                  "没有匹配的对话"
                ) : (
                  visible.map((chat) => (
                    <label
                      key={chat.id}
                      className="flex cursor-pointer items-center gap-3 rounded-md px-3 py-2 hover:bg-accent has-checked:bg-selected"
                    >
                      <input
                        type="checkbox"
                        disabled={action.pending}
                        checked={chatIds.includes(chat.id)}
                        onChange={(e) => {
                          action.reset();
                          select(
                            e.target.checked
                              ? [...chatIds, chat.id]
                              : chatIds.filter((id) => id !== chat.id),
                          );
                        }}
                      />
                      <span className="flex-1 truncate">{name(chat)}</span>
                      <span className="text-label-sm text-muted-foreground">
                        {chat.kind === "bot" ? "Bot" : "群聊"}
                      </span>
                    </label>
                  ))
                )}
              </div>
            </div>
            <Input
              placeholder="附加说明（可选）"
              aria-label="附加说明"
              value={note}
              disabled={action.pending}
              onChange={(e) => {
                action.reset();
                describe(e.target.value);
              }}
            />
            {(action.error || (chatIds.length > 0 && problem)) && (
              <div role="alert" className="text-body-sm text-destructive">
                {action.error ?? problem}
              </div>
            )}
          </>
        )}
        <DialogFooter>
          {action.done ? (
            <Button onClick={close}>完成</Button>
          ) : (
            <>
              {chatIds.length > 0 && (
                <Button
                  variant="ghost"
                  disabled={action.pending}
                  onClick={() => {
                    select([]);
                    action.reset();
                  }}
                >
                  清空选择
                </Button>
              )}
              <Button variant="outline" disabled={action.pending} onClick={close}>
                取消
              </Button>
              <Button
                disabled={!!problem || !!error || action.pending}
                onClick={() => void action.run()}
              >
                {action.pending
                  ? "正在转发…"
                  : chatIds.length
                    ? `转发（${chatIds.length}）`
                    : "转发"}
              </Button>
            </>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
