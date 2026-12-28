/** 团队里程碑列表和编辑弹窗。筛选只影响列表，编辑中的草稿独立于实时更新。 */
import {
  milestoneBodySchema,
  type Member,
  type Milestone,
  type MilestoneBody,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { milestoneRows, teamDay } from "./milestones.logic.ts";

type Props = {
  items: Milestone[];
  members: Member[];
  timezone: string;
  onSave: (body: MilestoneBody, id?: string) => Promise<unknown>;
  onRemove: (id: string) => Promise<unknown>;
};
const statuses = { pending: "未开始", active: "进行中", completed: "已完成" };
const tones = { pending: "default", active: "brand", completed: "success" } as const;

function Choices({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: Record<string, string>;
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {Object.entries(options).map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

/** 到期标识跟随筛选结果和团队日期。 */
export function MilestonesView({ items, members, timezone, onSave, onRemove }: Props) {
  const [status, setStatus] = useState("all");
  const [owner, setOwner] = useState("all");
  const [editor, setEditor] = useState<Milestone | null>();
  const owners: Record<string, string> = {
    none: "未分配",
    ...Object.fromEntries(members.map((m) => [m.id, m.name])),
  };
  const selected = owner in owners ? owner : "all";
  const today = teamDay(useNow(true), timezone);
  const rows = milestoneRows(items, today, status, selected);
  return (
    <Page
      narrow
      title="里程碑"
      actions={
        <Button onClick={() => setEditor(null)}>
          <Icon name="plus" />
          新建里程碑
        </Button>
      }
    >
      {items.length === 0 ? (
        <p className="py-12 text-center text-body-md text-muted-foreground">还没有里程碑</p>
      ) : (
        <>
          <div className="grid max-w-sm grid-cols-2 gap-3">
            <Choices
              label="按状态筛选"
              value={status}
              onChange={setStatus}
              options={{ all: "全部状态", ...statuses }}
            />
            <Choices
              label="按负责人筛选"
              value={selected}
              onChange={setOwner}
              options={{ all: "全部负责人", ...owners }}
            />
          </div>
          {rows.length === 0 ? (
            <div className="space-y-3 py-12 text-center text-body-sm text-muted-foreground">
              <p>没有符合条件的里程碑</p>
              <Button
                variant="outline"
                onClick={() => {
                  setOwner("all");
                  setStatus("all");
                }}
              >
                清除筛选
              </Button>
            </div>
          ) : (
            <ul className="divide-y rounded-xl border bg-card">
              {rows.map(({ item: m, next, overdue }) => (
                <li
                  key={m.id}
                  className="grid grid-cols-[1fr_auto] gap-x-3 gap-y-2 p-4 sm:grid-cols-[8rem_1fr_auto] sm:p-5"
                >
                  <div className="flex flex-wrap items-center gap-2 sm:flex-col sm:items-start">
                    <time dateTime={m.targetDate} className="text-body-sm font-medium tabular-nums">
                      {m.targetDate}
                    </time>
                    {next && <Badge variant="brand">下一个到期</Badge>}
                    {overdue && <Badge variant="destructive">已逾期</Badge>}
                  </div>
                  <div className="col-span-2 min-w-0 space-y-1.5 sm:col-span-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <h2 className="text-body-md font-medium wrap-anywhere">{m.name}</h2>
                      <Badge variant={tones[m.status]}>{statuses[m.status]}</Badge>
                    </div>
                    <p className="text-label-md wrap-anywhere text-muted-foreground">
                      负责人 · {owners[m.ownerId ?? "none"] ?? "未分配"}
                    </p>
                    {m.description && (
                      <p className="text-body-sm wrap-anywhere whitespace-pre-wrap text-muted-foreground">
                        {m.description}
                      </p>
                    )}
                  </div>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    className="col-start-2 row-start-1 sm:col-start-3"
                    aria-label={`编辑「${m.name}」`}
                    onClick={() => setEditor(m)}
                  >
                    <Icon name="edit" />
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {editor !== undefined && (
        <Editor
          item={editor}
          owners={owners}
          onSave={onSave}
          onRemove={onRemove}
          close={() => setEditor(undefined)}
        />
      )}
    </Page>
  );
}

function Editor({
  item,
  owners,
  onSave,
  onRemove,
  close,
}: Pick<Props, "onSave" | "onRemove"> & {
  item: Milestone | null;
  owners: Record<string, string>;
  close: () => void;
}) {
  const [draft, setDraft] = useState<MilestoneBody>(
    item ?? { name: "", targetDate: "", status: "pending", ownerId: null, description: "" },
  );
  const [deleting, setDeleting] = useState(false);
  const action = useAction(async () => {
    if (deleting && item) await onRemove(item.id);
    else {
      const problem = schemaProblem(milestoneBodySchema, draft);
      if (problem) throw new Error(problem);
      await onSave(milestoneBodySchema.parse(draft), item?.id);
    }
    close();
  });
  const update = (patch: Partial<MilestoneBody>) => {
    action.reset();
    setDraft({ ...draft, ...patch });
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{deleting ? "删除里程碑" : item ? "编辑里程碑" : "新建里程碑"}</DialogTitle>
        {deleting ? (
          <DialogDescription className="wrap-anywhere">
            删除「{item?.name}」后，所有成员都将看不到这个里程碑。此操作无法撤销。
          </DialogDescription>
        ) : (
          <form
            id="milestone-form"
            className="grid gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void action.run();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="milestone-name">名称</Label>
              <Input
                id="milestone-name"
                value={draft.name}
                onChange={(e) => update({ name: e.target.value })}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="milestone-date">目标日期</Label>
              <Input
                type="date"
                id="milestone-date"
                value={draft.targetDate}
                onChange={(e) => update({ targetDate: e.target.value })}
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div className="grid min-w-0 gap-1.5">
                <Label>负责人</Label>
                <Choices
                  label="负责人"
                  options={owners}
                  value={draft.ownerId ?? "none"}
                  onChange={(v) => update({ ownerId: v === "none" ? null : v })}
                />
              </div>
              <div className="grid min-w-0 gap-1.5">
                <Label>状态</Label>
                <Choices
                  label="状态"
                  options={statuses}
                  value={draft.status}
                  onChange={(v) => update({ status: milestoneBodySchema.shape.status.parse(v) })}
                />
              </div>
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="milestone-description">说明</Label>
              <Textarea
                id="milestone-description"
                value={draft.description}
                onChange={(e) => update({ description: e.target.value })}
              />
            </div>
          </form>
        )}
        {action.error && (
          <FieldHint error role="alert">
            {action.error}
          </FieldHint>
        )}
        <DialogFooter>
          {item && !deleting && (
            <Button
              className="mr-auto"
              variant="destructive"
              disabled={action.pending}
              onClick={() => {
                action.reset();
                setDeleting(true);
              }}
            >
              删除
            </Button>
          )}
          <Button
            variant="outline"
            disabled={action.pending}
            onClick={() => {
              if (deleting) {
                action.reset();
                setDeleting(false);
              } else close();
            }}
          >
            取消
          </Button>
          {deleting ? (
            <Button
              variant="destructive-soft"
              disabled={action.pending}
              onClick={() => void action.run()}
            >
              {action.pending ? "正在删除" : "确认删除"}
            </Button>
          ) : (
            <Button form="milestone-form" type="submit" disabled={action.pending}>
              {action.pending ? "正在保存" : "保存"}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
