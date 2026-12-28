/** 团队迭代按日期分组。同一天可以有多轮计划，每轮独立添加事项和更新进度。 */
import { useState } from "react";
import {
  type Member,
  type Sprint,
  type SprintItem,
  type SprintInput,
  type SprintItemInput,
  type SprintStatusChange,
  sprintSchema,
  sprintItemSchema,
  sprintStatusSchema,
} from "@minibot/protocol/api";
import { Page, EmptyState } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogFooter, DialogTitle } from "#components/ui/dialog.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { period, progress } from "./sprints.logic.ts";

type Props = {
  plans: Sprint[];
  members: Member[];
  timezone: string;
  create: (body: SprintInput) => Promise<{ id: string }>;
  add: (body: SprintItemInput) => Promise<unknown>;
  update: (body: SprintStatusChange) => Promise<unknown>;
};
const groups = ["当前", "即将开始", "历史"] as const;
const labels = { todo: "未开始", doing: "进行中", done: "已完成" };

function Status({ item, update }: { item: SprintItem; update: Props["update"] }) {
  const action = useAction(update);
  return (
    <div className="w-32">
      <Select
        value={item.status}
        disabled={action.pending}
        onValueChange={(status) =>
          void action.run(sprintStatusSchema.parse({ id: item.id, status }))
        }
      >
        <SelectTrigger aria-label={item.title + "的状态"}>
          <SelectValue />
        </SelectTrigger>
        <SelectContent>
          {sprintStatusSchema.shape.status.options.map((status) => (
            <SelectItem key={status} value={status}>
              <span
                className={
                  status === "done"
                    ? "text-success"
                    : status === "doing"
                      ? "text-brand"
                      : "text-muted-foreground"
                }
              >
                {labels[status]}
              </span>
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
      {action.error && <FieldHint error>{action.error}</FieldHint>}
    </div>
  );
}

function Plan({
  plan,
  members,
  update,
  onAdd,
}: { plan: Sprint; onAdd: () => void } & Pick<Props, "members" | "update">) {
  const { done, hours, percent } = progress(plan.items);
  return (
    <section className="rounded-2xl border bg-card">
      <div className="space-y-4 p-5">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div className="min-w-0 space-y-1">
            <h2 className="text-title wrap-anywhere">{plan.name}</h2>
            <p className="text-body-sm text-muted-foreground tabular-nums">
              {plan.start} 至 {plan.end}
            </p>
          </div>
          <Button variant="outline" onClick={onAdd}>
            <Icon name="plus" />
            添加事项
          </Button>
        </div>
        <p className="text-body-md whitespace-pre-wrap wrap-anywhere">{plan.goal}</p>
        <div className="space-y-2">
          <div className="flex justify-between gap-2 text-body-sm tabular-nums">
            <span className="text-muted-foreground">
              已完成 {done}/{plan.items.length} 项 · 预计 {hours} 小时
            </span>
            <strong>{percent}%</strong>
          </div>
          <div
            role="progressbar"
            aria-label="完成进度"
            aria-valuenow={percent}
            className="h-1.5 overflow-hidden rounded-full bg-muted"
          >
            <div style={{ width: percent + "%" }} className="h-full rounded-full bg-success" />
          </div>
        </div>
      </div>
      {plan.items.length === 0 && (
        <p className="border-t p-5 text-center text-body-sm text-muted-foreground">
          还没有计划事项
        </p>
      )}
      <ul>
        {plan.items.map((item) => (
          <li
            key={item.id}
            className="flex flex-wrap items-center justify-between gap-3 border-t px-5 py-3"
          >
            <div className="min-w-0 flex-1 basis-40 space-y-1 wrap-anywhere">
              <p className="text-body-md">{item.title}</p>
              <p className="text-body-sm text-muted-foreground">
                {members.find((m) => m.id === item.ownerId)?.name ?? "负责人已离开"} · {item.hours}{" "}
                小时
              </p>
            </div>
            <Status item={item} update={update} />
          </li>
        ))}
      </ul>
    </section>
  );
}

function Editor({
  plan,
  today,
  members,
  create,
  add,
  close,
  select,
}: {
  plan: Sprint | null;
  today: string;
  close: () => void;
  select: (p: SprintInput) => void;
} & Pick<Props, "members" | "create" | "add">) {
  const [ownerId, setOwner] = useState("");
  const action = useAction(async (data: FormData) => {
    const read = (key: string) => String(data.get(key) ?? "");
    if (plan) {
      const item = {
        title: read("title"),
        ownerId,
        hours: Number(read("hours")),
        sprintId: plan.id,
      };
      const issue = schemaProblem(sprintItemSchema, item);
      if (issue) throw new Error(issue);
      await add(item);
    } else {
      const input = {
        name: read("name"),
        start: read("start"),
        end: read("end"),
        goal: read("goal"),
      };
      const issue = schemaProblem(sprintSchema, input);
      if (issue) throw new Error(issue);
      await create(input);
      select(input);
    }
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined} showCloseButton={!action.pending}>
        <DialogTitle>{plan ? "添加事项" : "新建迭代"}</DialogTitle>
        <form
          className="max-h-[70dvh] space-y-4 overflow-y-auto p-1"
          noValidate
          onSubmit={(e) => {
            e.preventDefault();
            void action.run(new FormData(e.currentTarget));
          }}
        >
          {plan ? (
            <>
              <Label className="grid gap-2">
                事项标题
                <Input name="title" autoFocus />
              </Label>
              <div className="grid gap-2">
                <Label htmlFor="sprint-owner">负责人</Label>
                <Select value={ownerId} onValueChange={setOwner}>
                  <SelectTrigger id="sprint-owner">
                    <SelectValue placeholder="选择团队成员" />
                  </SelectTrigger>
                  <SelectContent>
                    {members.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.name} · {m.email}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Label className="grid gap-2">
                预估工时（小时）
                <Input name="hours" type="number" step="0.01" min="0.01" />
              </Label>
            </>
          ) : (
            <>
              <Label className="grid gap-2">
                迭代名称
                <Input name="name" autoFocus />
              </Label>
              <div className="grid gap-3 sm:grid-cols-2">
                <Label className="grid min-w-0 gap-2">
                  开始日期
                  <Input name="start" type="date" defaultValue={today} />
                </Label>
                <Label className="grid min-w-0 gap-2">
                  结束日期
                  <Input name="end" type="date" />
                </Label>
              </div>
              <Label className="grid gap-2">
                本轮目标
                <Textarea name="goal" rows={3} />
              </Label>
            </>
          )}
          {action.error && (
            <FieldHint error role="alert">
              {action.error}
            </FieldHint>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "保存中" : plan ? "添加" : "创建"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 跨过团队午夜后自动更新分组，正在填写的事项仍交给原迭代。 */
export function SprintsView({ plans, members, timezone, create, add, update }: Props) {
  const today = new Intl.DateTimeFormat("sv-SE", { timeZone: timezone }).format(useNow(true));
  const [tab, setTab] = useState<(typeof groups)[number]>("当前");
  const [editor, setEditor] = useState<Sprint | null | undefined>();
  const visible = plans.filter((p) => period(p, today) === tab);
  if (tab === "即将开始") visible.reverse();
  return (
    <Page
      narrow
      title="迭代"
      actions={
        <Button onClick={() => setEditor(null)}>
          <Icon name="plus" />
          新建迭代
        </Button>
      }
    >
      <div className="flex flex-wrap gap-1">
        {groups.map((group) => (
          <Button
            key={group}
            aria-pressed={tab === group}
            variant={tab === group ? "outline-muted" : "ghost"}
            onClick={() => setTab(group)}
          >
            {group} {plans.filter((p) => period(p, today) === group).length}
          </Button>
        ))}
      </div>
      {visible.length === 0 && (
        <EmptyState
          botId="sprints"
          title={
            tab === "当前"
              ? "当前没有迭代"
              : tab === "历史"
                ? "还没有历史迭代"
                : "没有即将开始的迭代"
          }
        >
          {tab === "历史"
            ? "过了结束日期的迭代会显示在这里。"
            : "新建迭代，定下本轮目标和起止日期。"}
        </EmptyState>
      )}
      {visible.map((plan) => (
        <Plan
          key={plan.id}
          plan={plan}
          members={members}
          update={update}
          onAdd={() => setEditor(plan)}
        />
      ))}
      {editor !== undefined && (
        <Editor
          plan={editor}
          today={today}
          members={members}
          create={create}
          add={add}
          select={(p) => setTab(period(p, today))}
          close={() => setEditor(undefined)}
        />
      )}
    </Page>
  );
}
