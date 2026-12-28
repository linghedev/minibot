/** 团队待办按本地日期标记逾期。成员可以手动交付，也可以把保存后的事项发给一个 Bot。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  editChatTaskTodoSchema,
  type ChatTaskTodo,
  type ChatTaskTodoEdit,
  type Member,
  type Bot,
} from "@minibot/protocol/api";
import { Choice, ChatTaskTodoFields, owners } from "#components/todo-fields.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { localDay } from "#lib/chatTaskTodos/extract.ts";
import { schemaProblem } from "#lib/form.ts";

const statuses = { pending: "待开始", doing: "进行中", done: "已完成" };
type Props = {
  items: ChatTaskTodo[];
  members: Member[];
  bots: Bot[];
  change: (id: string, body: ChatTaskTodoEdit | { botId: string }) => Promise<unknown>;
};
type Selection = { item: ChatTaskTodo; mode: "edit" | "execute" | "finish" };

function Editor({
  selection: { item, mode },
  members,
  bots,
  change,
  close,
}: { selection: Selection; close: () => void } & Omit<Props, "items">) {
  const [body, set] = useState<ChatTaskTodoEdit>({
    title: item.title,
    ownerId: item.ownerId,
    due: item.due,
    status: mode === "finish" ? "done" : item.status,
    link: item.link,
  });
  const [botId, choose] = useState(item.botId ?? "");
  const execute = mode === "execute";
  const action = useAction(async () => {
    await change(item.id, execute ? { botId } : body);
    close();
  });
  const problem = execute ? undefined : schemaProblem(editChatTaskTodoSchema, body);
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>
          {execute ? "交给 Bot 执行" : mode === "finish" ? "完成待办" : "编辑待办"}
        </DialogTitle>
        {execute ? (
          <>
            <DialogDescription>
              将事项和截止日期发送到所选 Bot 的对话。执行成功后自动完成待办。
            </DialogDescription>
            <p className="wrap-anywhere">{item.title}</p>
            <Choice
              label="执行 Bot"
              options={{
                choose: "选择 Bot",
                ...Object.fromEntries(bots.map((b) => [b.id, b.name])),
              }}
              value={botId || "choose"}
              change={(v) => choose(v === "choose" ? "" : v)}
            />
          </>
        ) : (
          <>
            <ChatTaskTodoFields
              members={members}
              value={body}
              change={(patch) => set({ ...body, ...patch })}
            />
            <Choice
              label="状态"
              value={body.status}
              options={statuses}
              change={(v) => set({ ...body, status: editChatTaskTodoSchema.shape.status.parse(v) })}
            />
            <label className="space-y-1 text-label-md">
              结果链接（选填）
              <Input
                value={body.link ?? ""}
                placeholder="https://"
                onChange={(e) => set({ ...body, link: e.target.value.trim() || null })}
              />
            </label>
          </>
        )}
        {(problem || action.error) && (
          <p role="alert" className="text-destructive text-body-sm">
            {problem || action.error}
          </p>
        )}
        <DialogFooter>
          <Button variant="ghost" onClick={close} disabled={action.pending}>
            取消
          </Button>
          <Button
            disabled={action.pending || !!problem || (execute && !botId)}
            onClick={() => void action.run()}
          >
            {action.pending ? "提交中…" : execute ? "开始执行" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 可以组合负责人、进度和日期条件，已完成的事项不计逾期。 */
export function ChatTaskTodosView({ items, members, bots, change }: Props) {
  const paths = usePaths();
  const [owner, setOwner] = useState("all");
  const [status, setStatus] = useState("all");
  const [due, setDue] = useState("all");
  const [selection, select] = useState<Selection>();
  const today = localDay(new Date(useNow(true)));
  const overdue = (t: ChatTaskTodo) => t.status !== "done" && !!t.due && t.due < today;
  const visible = items.filter(
    (t) =>
      (owner === "all" || owner === (t.ownerId ?? "none")) &&
      (status === "all" || status === t.status) &&
      (due === "all" ||
        (due === "late" && overdue(t)) ||
        (due === "today" && t.due === today) ||
        (due === "later" && t.due && t.due > today) ||
        (due === "none" && !t.due)),
  );
  const names = owners(members);
  return (
    <Page
      narrow
      title="待办"
      description={
        items.length
          ? items.filter((t) => t.status !== "done").length +
            " 条未完成 · " +
            items.filter(overdue).length +
            " 条逾期"
          : undefined
      }
    >
      <div className="grid gap-2 sm:grid-cols-3">
        <Choice
          label="按负责人筛选"
          value={owner}
          options={{ all: "全部负责人", ...names }}
          change={setOwner}
        />
        <Choice
          label="按状态筛选"
          value={status}
          options={{ all: "全部状态", ...statuses }}
          change={setStatus}
        />
        <Choice
          label="按截止日期筛选"
          value={due}
          options={{
            all: "全部截止日期",
            late: "已逾期",
            today: "今天截止",
            later: "今天以后",
            none: "无截止日期",
          }}
          change={setDue}
        />
      </div>
      {!visible.length ? (
        <div className="py-12 text-center text-body-md text-muted-foreground">
          {items.length ? "没有符合条件的待办" : "在消息的「更多消息操作」中选择「生成待办」。"}
        </div>
      ) : (
        <div className="divide-y border-y">
          {visible
            .toSorted((a, b) => Number(overdue(b)) - Number(overdue(a)))
            .map((item) => {
              const late = overdue(item);
              const bot = bots.find((b) => b.id === item.botId);
              const source =
                item.messageId &&
                item.chatId &&
                (item.sourceBotId
                  ? paths.botMessage(item.sourceBotId, item.messageId)
                  : paths.chatMessage(item.chatId, item.messageId));
              return (
                <article key={item.id} className="space-y-3 py-5">
                  <div className="flex flex-wrap items-center gap-3 text-label-md text-muted-foreground">
                    <span
                      className={
                        item.status === "done"
                          ? "text-success"
                          : item.status === "doing"
                            ? "text-brand"
                            : ""
                      }
                    >
                      {statuses[item.status]}
                    </span>
                    <span>{names[item.ownerId ?? "none"]}</span>
                    {item.due && (
                      <span className={late ? "font-medium text-destructive" : ""}>
                        {late ? "已逾期 · " : "截止 "}
                        {item.due}
                      </span>
                    )}
                    {bot && (
                      <span>
                        {bot.name}
                        {item.running ? " 执行中" : " 执行"}
                      </span>
                    )}
                  </div>
                  <h2 className="text-body-lg font-medium wrap-anywhere">{item.title}</h2>
                  {item.result && (
                    <p className="max-h-48 overflow-y-auto rounded-md bg-muted p-3 text-body-sm whitespace-pre-wrap wrap-anywhere">
                      {item.result}
                    </p>
                  )}
                  <div className="flex flex-wrap items-center gap-3 text-label-md">
                    {source ? (
                      <Link className="text-brand hover:underline" to={source}>
                        原消息
                      </Link>
                    ) : (
                      <span className="text-muted-foreground">原消息已删除</span>
                    )}
                    {item.link && (
                      <a
                        className="text-brand hover:underline"
                        href={item.link}
                        target="_blank"
                        rel="noreferrer"
                      >
                        结果链接
                      </a>
                    )}
                    {bot && item.replyId && (
                      <Link
                        className="text-brand hover:underline"
                        to={paths.botMessage(bot.id, item.replyId)}
                      >
                        Bot 回复
                      </Link>
                    )}
                    {!item.running && (
                      <div className="ml-auto flex flex-wrap gap-1">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => select({ item, mode: "edit" })}
                        >
                          编辑
                        </Button>
                        {item.status !== "done" && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              disabled={!bots.length}
                              onClick={() => select({ item, mode: "execute" })}
                            >
                              交给 Bot
                            </Button>
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={() => select({ item, mode: "finish" })}
                            >
                              完成
                            </Button>
                          </>
                        )}
                      </div>
                    )}
                  </div>
                </article>
              );
            })}
        </div>
      )}
      {selection && (
        <Editor
          selection={selection}
          members={members}
          bots={bots}
          change={change}
          close={() => select(undefined)}
        />
      )}
    </Page>
  );
}
