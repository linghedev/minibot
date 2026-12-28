/** 团队待办看板。筛选只影响可见卡片，拖放和状态菜单共用同一个移动操作。 */
import {
  todoBodySchema,
  todoStatusSchema,
  type Todo,
  type TodoBody,
  type Bot,
  type Member,
  type Chat,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Card } from "#components/ui/card.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import {
  DropdownMenu,
  DropdownMenuTrigger,
  DropdownMenuContent,
  DropdownMenuItem,
} from "#components/ui/dropdown-menu.tsx";
import { Input, Textarea, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectValue,
  SelectTrigger,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { usePaths } from "#lib/paths.ts";
import { cn } from "#lib/utils.ts";

type Status = Todo["status"];
type BoardProps = {
  todos: Todo[];
  bots: Bot[];
  members: Member[];
  chats: Chat[];
  timezone: string;
  save: (input: { id: string | undefined; body: TodoBody }) => Promise<unknown>;
  move: (input: { id: string; status: Status }) => Promise<unknown>;
  send: (input: { id: string; botId: string }) => Promise<unknown>;
};
const labels = { open: "未开始", doing: "进行中", done: "已完成" };
const dots = { open: "bg-faint-foreground", doing: "bg-brand", done: "bg-success" };
const statuses = todoStatusSchema.options;
type Option = { value: string; label: string };

function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Option[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function ownerKey(owner: Todo["owner"]) {
  return owner ? owner.kind + ":" + owner.id : "none";
}
function parseOwner(key: string): Todo["owner"] {
  if (key === "none" || key === "all") return null;
  return { kind: key.startsWith("bot:") ? "bot" : "member", id: key.slice(key.indexOf(":") + 1) };
}
function owners({ members, bots }: BoardProps) {
  return [
    { value: "none", label: "未分配" },
    ...members.map((m) => ({ value: "member:" + m.id, label: m.name })),
    ...bots.map((b) => ({ value: "bot:" + b.id, label: b.name + " · Bot" })),
  ];
}
function projects(todos: Todo[]) {
  return [...new Set(todos.map((t) => t.project).filter(Boolean))].toSorted();
}

function Editor({
  board,
  initial,
  close,
}: {
  board: BoardProps;
  initial: Todo | TodoBody;
  close: () => void;
}) {
  const paths = usePaths();
  const [draft, set] = useState<TodoBody>(initial);
  const card = "id" in initial ? initial : undefined;
  const source = board.chats.find((c) => c.id === draft.sourceId);
  const action = useAction(async () => {
    const error = schemaProblem(todoBodySchema, draft);
    if (error) throw new Error(error);
    await board.save({ id: card?.id, body: todoBodySchema.parse(draft) });
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{card ? "待办详情" : "新建待办"}</DialogTitle>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run();
          }}
        >
          <Label className="grid gap-1.5">
            标题
            <Input
              autoFocus
              placeholder="要完成什么？"
              value={draft.title}
              onChange={(e) => set({ ...draft, title: e.target.value })}
            />
          </Label>
          <Label className="grid gap-1.5">
            详情
            <Textarea
              className="max-h-48"
              placeholder="补充背景、进展或遇到的问题"
              value={draft.description}
              onChange={(e) => set({ ...draft, description: e.target.value })}
            />
          </Label>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid gap-1.5">
              <Label>负责人</Label>
              <Choice
                label="负责人"
                value={ownerKey(draft.owner)}
                options={owners(board)}
                onChange={(key) =>
                  set({
                    ...draft,
                    owner: parseOwner(key),
                  })
                }
              />
            </div>
            <div className="grid gap-1.5">
              <Label>状态</Label>
              <Choice
                label="状态"
                value={draft.status}
                options={statuses.map((value) => ({ value, label: labels[value] }))}
                onChange={(status) => set({ ...draft, status: todoStatusSchema.parse(status) })}
              />
            </div>
            <Label className="grid gap-1.5">
              项目
              <Input
                list="projects"
                placeholder="选择或输入"
                value={draft.project}
                onChange={(e) => set({ ...draft, project: e.target.value })}
              />
            </Label>
            <datalist id="projects">
              {projects(board.todos).map((p) => (
                <option key={p} value={p} />
              ))}
            </datalist>
            <Label className="grid min-w-0 gap-1.5">
              截止日期
              <Input
                type="date"
                value={draft.due ?? ""}
                onChange={(e) => set({ ...draft, due: e.target.value || null })}
              />
            </Label>
          </div>
          <div className="grid gap-1.5">
            <Label>来源对话</Label>
            <Choice
              label="来源对话"
              value={draft.sourceId ?? "none"}
              options={[
                { value: "none", label: "无" },
                ...board.chats.map((c) => ({
                  value: c.id,
                  label:
                    c.kind === "group"
                      ? "群聊 · " + c.name
                      : "Bot · " + (board.bots.find((b) => b.id === c.botId)?.name ?? "未知"),
                })),
              ]}
              onChange={(value) => set({ ...draft, sourceId: value === "none" ? null : value })}
            />
          </div>
          {(source || card?.messageId) && (
            <div className="flex gap-4 text-brand">
              {source && (
                <Link
                  to={source.kind === "group" ? paths.chat(source.id) : paths.bot(source.botId)}
                >
                  回到来源对话
                </Link>
              )}
              {card?.messageId && card.resultBotId && (
                <Link to={paths.botMessage(card.resultBotId, card.messageId)}>查看 Bot 回复</Link>
              )}
            </div>
          )}
          {action.error && (
            <p role="alert" className="text-destructive">
              {action.error}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "保存中…" : card ? "保存" : "新建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

function Dispatch({ board, card, close }: { board: BoardProps; card: Todo; close: () => void }) {
  const paths = usePaths();
  const [id, select] = useState(
    card.owner?.kind === "bot"
      ? card.owner.id
      : (board.bots.find((b) => workspaceStatus(b) === "ready")?.id ?? board.bots[0]?.id ?? ""),
  );
  const bot = board.bots.find((b) => b.id === id);
  const ready = bot && workspaceStatus(bot) === "ready";
  const action = useAction(async () => {
    await board.send({ id: card.id, botId: id });
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent>
        <DialogTitle>交给 Bot</DialogTitle>
        <DialogDescription>
          将「{card.title}」发到 Bot 的对话。任务启动后，Bot 会成为负责人，卡片移至进行中。
        </DialogDescription>
        {bot ? (
          <Choice
            label="处理待办的 Bot"
            value={id}
            options={board.bots.map((b) => ({ value: b.id, label: b.name }))}
            onChange={(value) => {
              select(value);
              action.reset();
            }}
          />
        ) : (
          <p>请先从侧栏新建 Bot。</p>
        )}
        {bot && !ready && <p>这个 Bot 的工作环境尚未就绪。</p>}
        {action.error && (
          <p role="alert" className="text-destructive">
            {action.error}
          </p>
        )}
        <DialogFooter>
          {bot && (
            <Button variant="ghost" asChild>
              <Link to={paths.bot(id)}>打开对话</Link>
            </Button>
          )}
          <Button disabled={!ready || action.pending} onClick={() => void action.run()}>
            {action.pending ? "正在发送…" : "发送待办"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 日期只在团队时区跨日后算逾期，已完成的卡片不再提醒。 */
export function BoardView(board: BoardProps) {
  const { todos } = board;
  const paths = usePaths();
  const [query, search] = useState("");
  const [owner, filterOwner] = useState("all");
  const [project, filterProject] = useState("");
  const [editing, edit] = useState<TodoBody | Todo>();
  const [sending, send] = useState<Todo>();
  const [drag, dragging] = useState<Todo>();
  const [over, highlight] = useState<Status>();
  const move = useAction(board.move);
  const now = useNow(true);
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: board.timezone }).format(now);
  const names = new Map(owners(board).map((o) => [o.value, o.label]));
  const matches = todos.filter(
    (t) =>
      (owner === "all" || ownerKey(t.owner) === owner) &&
      (!project || project === t.project) &&
      [t.title, t.description, t.project].some((s) =>
        s.toLowerCase().includes(query.trim().toLowerCase()),
      ),
  );
  function create(status: Status) {
    edit({
      title: "",
      description: "",
      project,
      status,
      sourceId: null,
      due: null,
      owner: parseOwner(owner),
    });
  }
  return (
    <Page
      title="看板"
      actions={
        <Button onClick={() => create("open")}>
          <Icon name="plus" />
          新建待办
        </Button>
      }
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="w-full sm:min-w-40 sm:flex-1">
          <Input
            type="search"
            placeholder="搜索标题、详情或项目"
            aria-label="搜索待办"
            value={query}
            onChange={(e) => search(e.target.value)}
          />
        </div>
        <div className="min-w-0 flex-1 sm:w-40 sm:flex-none">
          <Choice
            label="筛选负责人"
            value={owner}
            options={[{ value: "all", label: "全部负责人" }, ...owners(board)]}
            onChange={filterOwner}
          />
        </div>
        <div className="min-w-0 flex-1 sm:w-36 sm:flex-none">
          <Choice
            label="筛选项目"
            value={"p" + project}
            options={[
              { value: "p", label: "全部项目" },
              ...projects(todos).map((p) => ({ value: "p" + p, label: p })),
            ]}
            onChange={(p) => filterProject(p.slice(1))}
          />
        </div>
        {(query || project || owner !== "all") && (
          <Button
            variant="ghost"
            onClick={() => {
              search("");
              filterOwner("all");
              filterProject("");
            }}
          >
            清除筛选
          </Button>
        )}
      </div>
      {move.error && (
        <p role="alert" className="text-destructive">
          {move.error}
        </p>
      )}
      {move.pending && <p role="status">正在移动…</p>}
      <div className="grid gap-4 md:grid-cols-3">
        {statuses.map((status) => {
          const cards = matches.filter((t) => t.status === status);
          return (
            <section
              key={status}
              aria-label={labels[status]}
              className={cn(
                "flex min-h-44 min-w-0 flex-col gap-3 rounded-xl bg-muted p-3",
                over === status && drag?.status !== status && "ring-2 ring-brand",
              )}
              onDragOver={(e) => {
                if (drag) {
                  e.preventDefault();
                  highlight(status);
                }
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) highlight(undefined);
              }}
              onDrop={(e) => {
                e.preventDefault();
                if (drag && drag.status !== status) void move.run({ id: drag.id, status });
                dragging(undefined);
                highlight(undefined);
              }}
            >
              <header className="flex items-center gap-2 px-1">
                <span className={cn("size-2 rounded-full", dots[status])} />
                <h2 className="text-title">{labels[status]}</h2>
                <span className="text-label-md text-muted-foreground">{cards.length}</span>
                <div className="ml-auto">
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={"新建" + labels[status] + "待办"}
                    onClick={() => create(status)}
                  >
                    <Icon name="plus" />
                  </Button>
                </div>
              </header>
              {!cards.length && (
                <p className="my-auto pb-6 text-center text-body-sm text-muted-foreground">
                  {drag
                    ? "拖到这里"
                    : matches.length !== todos.length
                      ? "没有匹配的待办"
                      : "暂无待办"}
                </p>
              )}
              {cards.map((t) => {
                const late = t.due && t.due < today && status !== "done";
                return (
                  <Card
                    key={t.id}
                    draggable={!move.pending}
                    onDragStart={(e) => {
                      e.dataTransfer.setData("text/plain", t.id);
                      e.dataTransfer.effectAllowed = "move";
                      dragging(t);
                    }}
                    onDragEnd={() => {
                      dragging(undefined);
                      highlight(undefined);
                    }}
                    className={cn(
                      "relative cursor-grab hover:border-ring",
                      drag?.id === t.id && "opacity-50",
                    )}
                  >
                    <button
                      type="button"
                      className="cursor-pointer text-left after:absolute after:inset-0 after:rounded-xl"
                      onClick={() => edit(t)}
                    >
                      {t.project && (
                        <span className="mb-1 block truncate text-label-sm text-muted-foreground">
                          {t.project}
                        </span>
                      )}
                      <span className="block text-title wrap-anywhere">{t.title}</span>
                      {t.description && (
                        <span className="mt-1 line-clamp-2 text-body-sm wrap-anywhere text-muted-foreground">
                          {t.description}
                        </span>
                      )}
                    </button>
                    <div className="flex flex-wrap items-center justify-between gap-2 text-label-sm text-muted-foreground">
                      <span className="flex min-w-0 items-center gap-1.5">
                        {t.owner?.kind === "bot" && <BotAvatar id={t.owner.id} size={20} />}
                        <span className="truncate">{names.get(ownerKey(t.owner)) ?? "未分配"}</span>
                      </span>
                      <span
                        className={cn("inline-flex items-center gap-1", late && "text-destructive")}
                      >
                        <Icon name="clock" />
                        {late && "逾期 "}
                        {t.due ?? "无截止日期"}
                      </span>
                    </div>
                    {t.resultBotId && t.messageId && (
                      <Link
                        className="relative self-start text-label-md text-brand"
                        to={paths.botMessage(t.resultBotId, t.messageId)}
                      >
                        查看 Bot 回复
                      </Link>
                    )}
                    <div className="relative flex flex-wrap items-center justify-between gap-1 border-t pt-2">
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button
                            variant="outline-muted"
                            size="sm"
                            disabled={move.pending}
                            aria-label={"更改状态：" + t.title}
                          >
                            {labels[status]}
                            <Icon name="chevron-down" />
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent>
                          {statuses.map((s) => (
                            <DropdownMenuItem
                              key={s}
                              disabled={s === status}
                              onSelect={() => void move.run({ id: t.id, status: s })}
                            >
                              {labels[s]}
                            </DropdownMenuItem>
                          ))}
                        </DropdownMenuContent>
                      </DropdownMenu>
                      <Button size="sm" variant="ghost" onClick={() => send(t)}>
                        交给 Bot
                      </Button>
                    </div>
                  </Card>
                );
              })}
            </section>
          );
        })}
      </div>
      {editing && <Editor board={board} initial={editing} close={() => edit(undefined)} />}
      {sending && <Dispatch board={board} card={sending} close={() => send(undefined)} />}
    </Page>
  );
}
