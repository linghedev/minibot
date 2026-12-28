/** 消息操作打开一次批量编辑。勾选其他消息时只追加新草稿，保留已修改的内容。 */
import { createContext, useState } from "react";
import { Link } from "react-router";
import {
  createChatTaskTodosSchema,
  messageText,
  type Member,
  type Message,
  type ChatTaskTodoDraft,
} from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { extractChatTaskTodos } from "#lib/chatTaskTodos/extract.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { usePaths } from "#lib/paths.ts";
import { ChatTaskTodoFields } from "#components/todo-fields.tsx";

/** 仅启用待办保存的对话显示生成入口。 */
export const StartChatTaskTodos = createContext<((message: Message) => void) | null>(null);

type Draft = { key: string; item: ChatTaskTodoDraft };

/** 从当前消息开始，允许加入同一对话里已加载的消息。 */
export function ChatTaskTodoDrafts({
  initial,
  messages,
  members,
  save,
  close,
}: {
  initial: Message;
  messages: readonly Message[];
  members: Member[];
  save: (items: ChatTaskTodoDraft[]) => Promise<unknown>;
  close: () => void;
}) {
  const paths = usePaths();
  const generate = (message: Message) =>
    extractChatTaskTodos(message, members).map((item, i) => ({ key: message.id + "-" + i, item }));
  const [drafts, set] = useState<Draft[]>(() => generate(initial));
  const action = useAction(save);
  const items = drafts.map((d) => d.item);
  const problem = schemaProblem(createChatTaskTodosSchema, { items });
  const selected = new Set(items.map((t) => t.messageId));
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogTitle>{action.done ? "已保存 " + items.length + " 条待办" : "生成待办"}</DialogTitle>
        {action.done ? (
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              返回对话
            </Button>
            <Button asChild>
              <Link to={paths.chatTaskTodos}>查看待办</Link>
            </Button>
          </DialogFooter>
        ) : (
          <>
            <DialogDescription>
              核对事项、负责人和截止日期后保存。团队成员都能看到这些待办。
            </DialogDescription>
            <details className="rounded-md bg-muted p-3 text-body-sm">
              <summary className="cursor-pointer">选择讨论消息 · 已选 {selected.size} 条</summary>
              <div className="mt-2 max-h-48 overflow-y-auto">
                {messages.toReversed().map((m) => {
                  const text = messageText(m);
                  if (!text || m.run?.status === "running") return null;
                  return (
                    <label key={m.id} className="flex cursor-pointer items-start gap-2 py-2">
                      <input
                        type="checkbox"
                        checked={selected.has(m.id)}
                        onChange={(e) =>
                          set(
                            e.target.checked
                              ? [...drafts, ...generate(m)]
                              : drafts.filter((d) => d.item.messageId !== m.id),
                          )
                        }
                      />
                      <span className="line-clamp-2 wrap-anywhere">{text}</span>
                    </label>
                  );
                })}
              </div>
            </details>
            {drafts.map(({ key, item }) => (
              <div key={key} className="space-y-2 border-b pb-4">
                <div className="flex items-center justify-between gap-2 text-label-sm text-muted-foreground">
                  <span className="truncate">
                    {messageText(messages.find((m) => m.id === item.messageId) ?? initial)}
                  </span>
                  <Button
                    variant="ghost"
                    size="sm"
                    onClick={() => set(drafts.filter((d) => d.key !== key))}
                  >
                    移除
                  </Button>
                </div>
                <ChatTaskTodoFields
                  value={item}
                  members={members}
                  change={(patch) =>
                    set(
                      drafts.map((d) => (d.key === key ? { key, item: { ...item, ...patch } } : d)),
                    )
                  }
                />
              </div>
            ))}
            {(problem || action.error) && (
              <p role="alert" className="text-body-sm text-destructive">
                {problem || action.error}
              </p>
            )}
            <DialogFooter>
              <Button
                variant="outline"
                onClick={() =>
                  set([
                    ...drafts,
                    {
                      key: crypto.randomUUID(),
                      item: { title: "", ownerId: null, due: null, messageId: initial.id },
                    },
                  ])
                }
              >
                再加一条
              </Button>
              <Button disabled={!!problem || action.pending} onClick={() => void action.run(items)}>
                {action.pending ? "保存中…" : "保存 " + items.length + " 条待办"}
              </Button>
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
