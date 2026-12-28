/** 团队目标页。编辑时保留打开时的快照，实时刷新不覆盖尚未保存的输入。 */
import { goalBodySchema, type Goal, type GoalBody, type Member } from "@minibot/protocol/api";
import { useState } from "react";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import {
  Select,
  SelectValue,
  SelectContent,
  SelectItem,
  SelectTrigger,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { goalStatus } from "./goals.logic.ts";

type Props = {
  members: Member[];
  goals: Goal[];
  me: string;
  save: (body: GoalBody, goal?: Goal) => Promise<unknown>;
  remove: (id: string) => Promise<unknown>;
};
type Edit =
  | { mode: "新建目标"; goal?: undefined }
  | { mode: "更新进度" | "编辑目标" | "删除目标"; goal: Goal };

function Owner({
  members,
  value,
  change,
  filter = false,
}: {
  members: Member[];
  value: string;
  change: (id: string) => void;
  filter?: boolean;
}) {
  return (
    <Select value={value} onValueChange={change}>
      <SelectTrigger aria-label={filter ? "按负责人筛选" : "负责人"}>
        <SelectValue placeholder="选择负责人" />
      </SelectTrigger>
      <SelectContent>
        {filter && <SelectItem value="all">全部负责人</SelectItem>}
        {members.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {m.name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Editor({ edit, props, close }: { edit: Edit; props: Props; close: () => void }) {
  const { goal, mode } = edit;
  const progress = mode === "更新进度";
  const deleting = mode === "删除目标";
  const [owner, setOwner] = useState(goal?.ownerId ?? props.me);
  const [rows, setRows] = useState(() =>
    (goal?.results ?? [{ name: "", current: 0, target: "" }]).map((r, key) => ({ ...r, key })),
  );
  const action = useAction(async (form: FormData) => {
    if (deleting) {
      await props.remove(goal.id);
      return;
    }
    const read = (name: string) => String(form.get(name) ?? "");
    const body = {
      name: goal && progress ? goal.name : read("name"),
      description: goal && progress ? goal.description : read("description"),
      deadline: goal && progress ? goal.deadline : read("deadline"),
      ownerId: owner,
      results: rows.map((r) => ({
        name: progress ? r.name : read("result" + r.key),
        target: progress ? Number(r.target) : Number(read("target" + r.key)),
        current: Number(read("current" + r.key) || NaN),
      })),
    };
    const problem = schemaProblem(goalBodySchema, body);
    if (problem) throw new Error(problem);
    await props.save(body, goal);
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogTitle>{mode}</DialogTitle>
        <DialogDescription className={goal ? "break-words" : "sr-only"}>
          {goal?.name ?? "填写目标和可衡量的结果"}
          {deleting && " 的所有结果也会被删除，无法恢复。"}
        </DialogDescription>
        <form
          className="grid gap-4"
          onSubmit={async (e) => {
            e.preventDefault();
            if (await action.run(new FormData(e.currentTarget))) close();
          }}
        >
          {!deleting && (
            <>
              {!progress && (
                <>
                  <Label>
                    目标名称
                    <Input
                      name="name"
                      defaultValue={goal?.name}
                      placeholder="例如，让新成员能独立部署项目"
                    />
                  </Label>
                  <div className="grid gap-3 sm:grid-cols-2">
                    <div>
                      <Label>负责人</Label>
                      <Owner members={props.members} value={owner} change={setOwner} />
                    </div>
                    <Label>
                      截止日期
                      <Input name="deadline" type="date" defaultValue={goal?.deadline} />
                    </Label>
                  </div>
                  <Label>
                    说明
                    <Textarea name="description" defaultValue={goal?.description} />
                  </Label>
                </>
              )}
              <div className="space-y-3">
                {rows.map((r) => (
                  <div
                    key={r.key}
                    className="grid grid-cols-2 items-end gap-2 sm:grid-cols-[2fr_1fr_1fr_auto]"
                  >
                    {progress ? (
                      <span className="col-span-2 self-center break-words text-body-md sm:col-span-1">
                        {r.name}
                      </span>
                    ) : (
                      <Label className="col-span-2 sm:col-span-1">
                        可衡量的结果
                        <Input
                          name={"result" + r.key}
                          defaultValue={r.name}
                          placeholder="例如，独立部署人数"
                        />
                      </Label>
                    )}
                    <Label>
                      当前值
                      <Input
                        type="number"
                        step="any"
                        name={"current" + r.key}
                        defaultValue={r.current}
                      />
                    </Label>
                    {progress ? (
                      <div className="self-center text-body-sm text-muted-foreground">
                        目标值 {r.target}
                      </div>
                    ) : (
                      <Label>
                        目标值
                        <Input
                          type="number"
                          step="any"
                          name={"target" + r.key}
                          defaultValue={r.target}
                        />
                      </Label>
                    )}
                    {!progress && rows.length > 1 && (
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => setRows(rows.filter((item) => item.key !== r.key))}
                      >
                        移除
                      </Button>
                    )}
                  </div>
                ))}
                {!progress && (
                  <Button
                    variant="outline"
                    size="sm"
                    onClick={() =>
                      setRows([
                        ...rows,
                        { key: rows.at(-1)!.key + 1, name: "", current: 0, target: "" },
                      ])
                    }
                  >
                    添加结果
                  </Button>
                )}
              </div>
            </>
          )}
          {action.error && <FieldHint error>{action.error}</FieldHint>}
          <DialogFooter>
            <Button variant="ghost" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button
              type="submit"
              variant={deleting ? "destructive-soft" : "default"}
              disabled={action.pending}
            >
              {action.pending ? "处理中…" : deleting ? "确认删除" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 成员按负责人查看目标，更新进度时只显示当前值输入框。 */
export function GoalsView(props: Props) {
  const { goals, members, me } = props;
  const [filter, setFilter] = useState("all");
  const [edit, setEdit] = useState<Edit>();
  const now = new Date(useNow(true));
  const selected = members.some((m) => m.id === filter) ? filter : "all";
  const list = goals.filter((g) => selected === "all" || g.ownerId === selected);
  return (
    <Page
      title="目标"
      narrow
      actions={<Button onClick={() => setEdit({ mode: "新建目标" })}>新建目标</Button>}
    >
      <div className="w-48 max-w-full">
        <Owner members={members} value={selected} change={setFilter} filter />
      </div>
      {!list.length && (
        <p className="py-12 text-center text-body-md text-muted-foreground">
          {selected === "all"
            ? "还没有目标。新建一个目标，写下团队要达成的结果。"
            : "这位成员暂时没有负责的目标"}
        </p>
      )}
      {list.map((goal) => {
        const { progress, overdue } = goalStatus(goal, now);
        const canEdit = !goal.ownerId || goal.ownerId === me || goal.creatorId === me;
        return (
          <article key={goal.id} className="space-y-4 rounded-xl border bg-card p-5">
            <div className="flex items-start justify-between gap-4">
              <div className="min-w-0 space-y-1">
                <h2 className="text-headline-md break-words">{goal.name}</h2>
                <div className="flex flex-wrap gap-x-3 text-body-sm text-muted-foreground">
                  <span>{members.find((m) => m.id === goal.ownerId)?.name ?? "待分配"}</span>
                  <span>{goal.deadline} 截止</span>
                  {overdue && <strong className="text-destructive">已逾期</strong>}
                  {progress === 100 && <strong className="text-brand">已完成</strong>}
                </div>
              </div>
              <span className="text-headline-lg tabular-nums">{progress}%</span>
            </div>
            <div
              className="h-2 overflow-hidden rounded-full bg-muted"
              role="progressbar"
              aria-label={goal.name}
              aria-valuenow={progress}
            >
              <div className="h-full rounded-full bg-brand" style={{ width: progress + "%" }} />
            </div>
            {goal.description && (
              <p className="text-body-sm whitespace-pre-wrap text-muted-foreground break-words">
                {goal.description}
              </p>
            )}
            <dl className="divide-y">
              {goal.results.map((r) => (
                <div key={r.name} className="flex justify-between gap-4 py-2 text-body-md">
                  <dt className="min-w-0 break-words">{r.name}</dt>
                  <dd className="shrink-0 tabular-nums">
                    {r.current} <span className="text-muted-foreground">/ {r.target}</span>
                  </dd>
                </div>
              ))}
            </dl>
            {canEdit && (
              <div className="flex flex-wrap justify-end gap-2">
                <Button
                  size="sm"
                  variant="destructive"
                  onClick={() => setEdit({ mode: "删除目标", goal })}
                >
                  删除
                </Button>
                <Button
                  size="sm"
                  variant="ghost"
                  onClick={() => setEdit({ mode: "编辑目标", goal })}
                >
                  编辑
                </Button>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => setEdit({ mode: "更新进度", goal })}
                >
                  更新进度
                </Button>
              </div>
            )}
          </article>
        );
      })}
      {edit && <Editor edit={edit} props={props} close={() => setEdit(undefined)} />}
    </Page>
  );
}
