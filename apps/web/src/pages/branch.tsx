/** 主对话按原消息组织分支。打开时挂载独立的消息区和草稿，主对话保留原来的阅读位置。 */
import { useMemo, useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { messageText, openBranchSchema, type Branch, type Message } from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import { Input, FieldHint } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
} from "#components/ui/dialog.tsx";
import { ChatPane } from "#components/chat/chat-pane.tsx";
import { Composer } from "#components/chat/composer.tsx";
import {
  Conversation,
  lastOwnId,
  type ConversationDirectory,
} from "#components/chat/conversation.tsx";
import { useChatState } from "#components/chat/session.tsx";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { chatQueries, useBranchActions } from "#lib/chats/queries.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { schemaProblem } from "#lib/form.ts";
import { errorText } from "#lib/errors.ts";
import { useConversation } from "./use-conversation.ts";

type Actions = ReturnType<typeof useBranchActions>;
type Scope = {
  allowed: readonly string[] | undefined;
  actions: Actions;
  parent?: Actions;
  byId: ReadonlyMap<string, Branch>;
};

/** 群聊和 Bot 对话共用，嵌套分支沿用最外层的 Bot 范围。 */
export function useBranchConversation(
  chatId: string,
  allowed: readonly string[] | undefined,
  parent?: Scope["parent"],
) {
  const c = useConversation(chatId);
  const query = useQuery(chatQueries.branches(chatId));
  const { open, resolve, conclude } = useBranchActions(chatId);
  const dir = useMemo<ConversationDirectory>(() => {
    const byRoot = new Map<string, Branch[]>();
    for (const branch of query.data ?? []) {
      const existing = byRoot.get(branch.root.id);
      if (existing) existing.push(branch);
      else byRoot.set(branch.root.id, [branch]);
    }
    const scope: Scope = {
      allowed,
      actions: { open, resolve, conclude },
      byId: new Map(query.data?.map((b) => [b.id, b])),
      ...(parent && { parent }),
    };
    return {
      ...c.dir,
      inBranch: !!parent,
      branches: (message) => (
        <BranchLinks message={message} items={byRoot.get(message.id) ?? []} scope={scope} />
      ),
    };
  }, [c.dir, query.data, open, resolve, conclude, parent, allowed]);
  return {
    ...c,
    dir,
    loading: c.loading || (!query.data && query.isError),
    error: c.error ?? (query.isError ? errorText(query.error) : undefined),
    retry: () => {
      c.retry();
      void query.refetch();
    },
  };
}

function BranchLinks({
  message,
  items,
  scope,
}: {
  message: Message;
  items: Branch[];
  scope: Scope;
}) {
  const [creating, setCreating] = useState(false);
  const [selected, setSelected] = useState<Branch>();
  const [name, setName] = useState("");
  const active = items.filter((b) => !b.resolved);
  const closed = items.filter((b) => b.resolved);
  const source = message.reference?.branchId
    ? scope.byId.get(message.reference.branchId)
    : undefined;
  const current = selected && (scope.byId.get(selected.id) ?? selected);
  const create = useAction(async () => {
    const body = { messageId: message.id, name };
    const problem = schemaProblem(openBranchSchema, body);
    if (problem) throw new Error(problem);
    setSelected(await scope.actions.open(body));
    setName("");
    setCreating(false);
  });
  const publish = useAction(() =>
    scope.parent?.conclude({ id: message.chatId, messageId: message.id }),
  );
  const link = (b: Branch) => (
    <button
      key={b.id}
      type="button"
      onClick={() => setSelected(b)}
      className="flex w-full min-w-0 items-center gap-2 rounded-sm px-2 py-1 text-left hover:bg-accent"
    >
      <span className="max-w-44 truncate font-medium text-brand">{b.name}</span>
      <span className="min-w-0 flex-1 truncate text-muted-foreground">
        {b.preview ?? "暂无回复"}
      </span>
    </button>
  );
  return (
    <>
      <div className="flex max-w-full flex-wrap items-center gap-3 px-1 text-label-sm text-muted-foreground">
        {source && (
          <button
            type="button"
            className="text-brand hover:underline"
            onClick={() => setSelected(source)}
          >
            查看来源分支
          </button>
        )}
        {items.length > 0 && <span>{items.length} 个分支</span>}
        <button
          type="button"
          className="hover:text-brand"
          onClick={() => {
            create.reset();
            setCreating(true);
          }}
        >
          开分支
        </button>
        {scope.parent && message.run?.status !== "running" && messageText(message) && (
          <button
            type="button"
            className="hover:text-brand"
            disabled={publish.pending || publish.done}
            onClick={() => void publish.run()}
          >
            {publish.done ? "已写回" : publish.pending ? "正在写回…" : "作为结论写回"}
          </button>
        )}
        {publish.error && <FieldHint error>{publish.error}</FieldHint>}
      </div>
      {items.length > 0 && (
        <div className="w-full max-w-sm min-w-0 border-l-2 pl-1 text-label-md">
          {active.map(link)}
          {closed.length > 0 && (
            <details>
              <summary className="cursor-pointer px-2 py-1 text-label-sm text-muted-foreground">
                已解决 · {closed.length}
              </summary>
              {closed.map(link)}
            </details>
          )}
        </div>
      )}
      {creating && (
        <Dialog open onOpenChange={setCreating}>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>开分支</DialogTitle>
              <DialogDescription className="line-clamp-3 wrap-anywhere">
                {messageText(message) || "原消息"}
              </DialogDescription>
            </DialogHeader>
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                void create.run();
              }}
            >
              <Input
                aria-label="分支名称"
                placeholder="分支名称，例如 上线时间"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
              {create.error && <FieldHint error>{create.error}</FieldHint>}
              <Button disabled={create.pending} type="submit">
                {create.pending ? "正在创建…" : "开始讨论"}
              </Button>
            </form>
          </DialogContent>
        </Dialog>
      )}
      {current && (
        <Dialog
          open
          onOpenChange={(value) => {
            if (!value) setSelected(undefined);
          }}
        >
          <DialogContent
            fullScreen
            className="sm:inset-y-5 sm:right-5 sm:left-auto sm:w-[min(42rem,90vw)] sm:rounded-3xl sm:border sm:shadow-popover"
          >
            <BranchDiscussion branch={current} scope={scope} close={() => setSelected(undefined)} />
          </DialogContent>
        </Dialog>
      )}
    </>
  );
}

function BranchDiscussion({
  branch,
  scope,
  close,
}: {
  branch: Branch;
  scope: Scope;
  close: () => void;
}) {
  const c = useBranchConversation(branch.id, scope.allowed, scope.actions);
  const state = useChatState(branch.id);
  const now = useNow(false);
  const change = useAction(async () => {
    await scope.actions.resolve({ id: branch.id, resolved: !branch.resolved });
    if (!branch.resolved) close();
  });
  const candidates = c.candidates.filter(
    (bot) => !scope.allowed || scope.allowed.includes(bot.botId),
  );
  const running = new Set(
    c.messages.flatMap((m) =>
      m.run?.status === "running" && m.author.kind === "bot" ? [m.author.id] : [],
    ),
  );
  const author = branch.root.author;
  const name =
    author.kind === "member"
      ? c.dir.members.get(author.id)?.name
      : author.kind === "bot"
        ? c.dir.bots.get(author.id)?.name
        : author.name;
  return (
    <>
      <header className="flex shrink-0 flex-col gap-2 border-b p-4">
        <div className="flex items-center justify-between gap-2 pr-10">
          <DialogTitle className="truncate">{branch.name}</DialogTitle>
          <Button
            size="sm"
            variant="outline"
            disabled={change.pending}
            onClick={() => void change.run()}
          >
            {change.pending ? "正在更新…" : branch.resolved ? "重新打开" : "标记为已解决"}
          </Button>
        </div>
        <DialogDescription className="max-h-24 overflow-y-auto border-l-2 pl-3 whitespace-pre-wrap wrap-anywhere">
          {name ?? "原消息"} · {branch.root.text || "这条消息没有正文"}
        </DialogDescription>
        {change.error && <FieldHint error>{change.error}</FieldHint>}
      </header>
      {c.loading ? (
        c.error ? (
          <LoadError what="分支" error={c.error} onRetry={c.retry} />
        ) : (
          <Loading />
        )
      ) : (
        <ChatPane
          state={state}
          older={c.older}
          firstId={c.messages[0]?.id}
          ownId={lastOwnId(c.messages, c.dir.meId)}
          footer={
            branch.resolved ? (
              <p className="text-center text-body-sm text-muted-foreground">
                已解决，重新打开后可继续讨论
              </p>
            ) : (
              <Composer
                placeholder="回复分支，输入 @ 提及成员或 Bot"
                candidates={candidates}
                dir={c.dir}
                running={running}
                draft={state.draft}
                onSend={c.onSend}
                upload={c.upload}
              />
            )
          }
        >
          {c.messages.length ? (
            <Conversation
              messages={c.messages}
              variant="group"
              groupBotIds={new Set(candidates.map((b) => b.botId))}
              dir={c.dir}
              now={now}
              onFillSecret={c.onFillSecret}
            />
          ) : (
            <p className="py-6 text-center text-body-sm text-muted-foreground">还没有回复</p>
          )}
        </ChatPane>
      )}
    </>
  );
}
