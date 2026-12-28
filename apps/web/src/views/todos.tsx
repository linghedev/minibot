/** 团队待办的展开详情。筛选和编辑草稿留在本地，进度始终从完整清单计算。 */
import { useState } from "react";
import {
  type Member,
  type TeamTodo,
  type Subtask,
  type SubtaskBody,
  type SubtaskPatch,
  todoBodySchema,
  subtaskBodySchema,
} from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input } from "#components/ui/input.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import {
  AlertDialog,
  AlertDialogTrigger,
  AlertDialogContent,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
  AlertDialogAction,
} from "#components/ui/alert-dialog.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Team = {
  members: Member[];
  actions: {
    create: (title: string) => Promise<{ id: string }>;
    add: (id: string, body: SubtaskBody) => Promise<unknown>;
    edit: (id: string, patch: SubtaskPatch) => Promise<unknown>;
    remove: (id: string) => Promise<unknown>;
  };
};

function TaskForm({
  members,
  task,
  onSave,
  onCancel,
}: {
  members: Member[];
  task?: Subtask;
  onSave: (body: SubtaskBody) => Promise<unknown>;
  onCancel?: () => void;
}) {
  const [title, setTitle] = useState(task?.title ?? "");
  const [owner, setOwner] = useState(task?.assigneeId ?? "none");
  const save = useAction(async () => {
    const body = { title, assigneeId: owner === "none" ? null : owner };
    const problem = schemaProblem(subtaskBodySchema, body);
    if (problem) throw new Error(problem);
    await onSave(body);
    setTitle("");
    setOwner("none");
  });
  return (
    <form
      className="space-y-2"
      onSubmit={(e) => {
        e.preventDefault();
        void save.run();
      }}
    >
      <div className="flex flex-wrap items-center gap-2">
        <div className="min-w-0 basis-full sm:flex-1">
          <Input
            aria-label="子任务标题"
            placeholder="添加子任务"
            value={title}
            disabled={save.pending}
            onChange={(e) => setTitle(e.target.value)}
          />
        </div>
        <div className="min-w-0 flex-1 sm:max-w-40">
          <Select value={owner} onValueChange={setOwner} disabled={save.pending}>
            <SelectTrigger aria-label="负责人">
              <SelectValue placeholder="选择负责人" />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="none">未分配</SelectItem>
              {members.map((m) => (
                <SelectItem key={m.id} value={m.id}>
                  {m.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        {onCancel && (
          <Button type="button" variant="ghost" disabled={save.pending} onClick={onCancel}>
            取消
          </Button>
        )}
        <Button type="submit" variant={task ? "default" : "outline"} disabled={save.pending}>
          {save.pending ? "保存中…" : task ? "保存" : "添加"}
        </Button>
      </div>
      {save.error && <FieldHint error>{save.error}</FieldHint>}
    </form>
  );
}

function TaskRow({ task, members, actions }: Team & { task: Subtask }) {
  const [editing, setEditing] = useState(false);
  const toggle = useAction(() => actions.edit(task.id, { done: !task.done }));
  const remove = useAction(() => actions.remove(task.id));
  const owner = members.find((m) => m.id === task.assigneeId);
  if (editing)
    return (
      <li className="py-3">
        <TaskForm
          task={task}
          members={members}
          onCancel={() => setEditing(false)}
          onSave={async (body) => {
            await actions.edit(task.id, body);
            setEditing(false);
          }}
        />
      </li>
    );
  return (
    <li className="py-2">
      <div className="flex items-center gap-2">
        <label className="flex min-w-0 flex-1 cursor-pointer items-center gap-3 py-1.5 text-body-md">
          <input
            type="checkbox"
            className="size-4 shrink-0 cursor-pointer accent-brand"
            checked={task.done}
            disabled={toggle.pending}
            onChange={() => void toggle.run()}
          />
          <span
            className={
              task.done ? "wrap-anywhere text-muted-foreground line-through" : "wrap-anywhere"
            }
          >
            {task.title}
          </span>
        </label>
        <span
          className="max-w-1/4 truncate rounded-full bg-muted px-2.5 py-1 text-label-sm text-muted-foreground"
          title={owner?.email}
        >
          {owner?.name ?? "未分配"}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          aria-label={`编辑「${task.title}」`}
          disabled={toggle.pending}
          onClick={() => setEditing(true)}
        >
          <Icon name="edit" />
        </Button>
        <AlertDialog
          onOpenChange={(open) => {
            if (open) remove.reset();
          }}
        >
          <AlertDialogTrigger asChild>
            <Button variant="ghost" size="icon-sm" aria-label={`删除「${task.title}」`}>
              <Icon name="trash" />
            </Button>
          </AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogTitle>删除子任务？</AlertDialogTitle>
            <AlertDialogDescription>
              删除「{task.title}」后，所有成员都将看不到这条子任务。
            </AlertDialogDescription>
            {remove.error && <FieldHint error>{remove.error}</FieldHint>}
            <AlertDialogFooter>
              <AlertDialogCancel disabled={remove.pending}>取消</AlertDialogCancel>
              <AlertDialogAction
                disabled={remove.pending}
                onClick={(e) => {
                  e.preventDefault();
                  void remove.run();
                }}
              >
                {remove.pending ? "删除中…" : "删除"}
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      </div>
      {toggle.error && <FieldHint error>{toggle.error}</FieldHint>}
    </li>
  );
}

function TodoDetail({ todo, members, actions }: Team & { todo: TeamTodo }) {
  const [remaining, setRemaining] = useState(false);
  const visible = remaining ? todo.subtasks.filter((t) => !t.done) : todo.subtasks;
  return (
    <div className="space-y-3 border-t px-4 py-4 sm:px-5">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-label-lg">子任务</h2>
        <label className="flex cursor-pointer items-center gap-2 text-body-sm text-muted-foreground">
          <input
            type="checkbox"
            className="size-4 accent-brand"
            checked={remaining}
            onChange={(e) => setRemaining(e.target.checked)}
          />
          只看未完成
        </label>
      </div>
      {visible.length ? (
        <ul className="divide-y">
          {visible.map((task) => (
            <TaskRow key={task.id} task={task} members={members} actions={actions} />
          ))}
        </ul>
      ) : (
        <p className="py-3 text-center text-body-sm text-muted-foreground">
          {todo.subtasks.length ? "子任务已全部完成" : "还没有子任务"}
        </p>
      )}
      <TaskForm members={members} onSave={(body) => actions.add(todo.id, body)} />
    </div>
  );
}

/** 新建后展开对应待办，其他成员的新建操作不改变当前展开项。 */
export function TodosView({ todos, members, actions }: Team & { todos: TeamTodo[] }) {
  const [title, setTitle] = useState("");
  const [open, setOpen] = useState<string>();
  const create = useAction(async () => {
    const problem = schemaProblem(todoBodySchema, { title });
    if (problem) throw new Error(problem);
    const { id } = await actions.create(title.trim());
    setTitle("");
    setOpen(id);
  });
  return (
    <Page narrow title="团队待办">
      <form
        className="space-y-2"
        onSubmit={(e) => {
          e.preventDefault();
          void create.run();
        }}
      >
        <div className="flex items-center gap-2">
          <Input
            aria-label="待办标题"
            placeholder="待办标题"
            value={title}
            disabled={create.pending}
            onChange={(e) => setTitle(e.target.value)}
          />
          <Button type="submit" disabled={create.pending}>
            <Icon name="plus" />
            {create.pending ? "新建中…" : "新建待办"}
          </Button>
        </div>
        {create.error && <FieldHint error>{create.error}</FieldHint>}
      </form>
      {!todos.length && (
        <p className="py-10 text-center text-body-sm text-muted-foreground">
          新建第一条待办，拆成子任务分给团队成员。
        </p>
      )}
      <div className="space-y-3">
        {todos.map((todo) => {
          const total = todo.subtasks.length;
          const done = todo.subtasks.filter((t) => t.done).length;
          const expanded = open === todo.id;
          return (
            <section key={todo.id} className="rounded-lg border bg-card">
              <button
                type="button"
                aria-expanded={expanded}
                className="flex w-full cursor-pointer items-center gap-3 rounded-lg px-4 py-4 text-left hover:bg-accent sm:px-5"
                onClick={() => setOpen(expanded ? undefined : todo.id)}
              >
                <Icon
                  name={expanded ? "chevron-down" : "chevron-right"}
                  className="shrink-0 text-muted-foreground"
                />
                <span className="min-w-0 flex-1 text-body-lg font-medium wrap-anywhere">
                  {todo.title}
                </span>
                <span className="hidden h-1.5 w-24 overflow-hidden rounded-full bg-muted sm:block">
                  <span
                    className="block h-full rounded-full bg-brand"
                    style={{ width: `${total ? (done / total) * 100 : 0}%` }}
                  />
                </span>
                <span
                  className="text-label-lg text-muted-foreground tabular-nums"
                  aria-live="polite"
                >
                  {done}/{total}
                </span>
              </button>
              {expanded && <TodoDetail todo={todo} members={members} actions={actions} />}
            </section>
          );
        })}
      </div>
    </Page>
  );
}
