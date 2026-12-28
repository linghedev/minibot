/** 团队工时明细和事项汇总。编辑使用独立草稿，其他成员的实时更新不会覆盖输入。 */
import { useState } from "react";
import { timeLogBodySchema, type TimeLog, type TimeLogBody } from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectTrigger,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { allLogs, calendarDate, duration, summarize, weekRange } from "./time-logs.logic.ts";

type Write = (
  change: { body: TimeLogBody; id?: string } | { id: string; body?: never },
) => Promise<unknown>;
type Draft = { kind: "new" } | { kind: "edit" | "delete"; row: TimeLog };

/** 修改和删除仅对当前成员的记录显示，服务端再次检查身份。 */
export function TimeLogsView({
  logs,
  meId,
  onWrite,
}: {
  logs: TimeLog[];
  meId: string;
  onWrite: Write;
}) {
  const [filter, setFilter] = useState({ ...allLogs, memberName: "" });
  const [draft, setDraft] = useState<Draft>();
  const members = new Map(logs.map((row) => [row.memberId, row.memberName]));
  // 其他成员删掉最后一条匹配记录后，仍要显示当前选中的筛选条件。
  if (filter.memberId && !members.has(filter.memberId))
    members.set(filter.memberId, filter.memberName);
  const items = [...new Set(logs.map((row) => row.item))];
  if (filter.item && !items.includes(filter.item)) items.push(filter.item);
  const invalid = filter.to !== "" && filter.from > filter.to;
  const summary = summarize(logs, filter);
  const limit = filter.item || filter.memberId || filter.from || filter.to;
  return (
    <Page
      title="工时"
      actions={<Button onClick={() => setDraft({ kind: "new" })}>记录工时</Button>}
    >
      <section className="space-y-3">
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
          <div className="min-w-0 space-y-1">
            <Label htmlFor="log-member">成员</Label>
            <Select
              value={filter.memberId || "all"}
              onValueChange={(value) =>
                setFilter({
                  ...filter,
                  memberId: value === "all" ? "" : value,
                  memberName: members.get(value) ?? "",
                })
              }
            >
              <SelectTrigger id="log-member">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">全部成员</SelectItem>
                {[...members].map(([id, name]) => (
                  <SelectItem key={id} value={id}>
                    {name}
                    {id === meId ? "（我）" : ""}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          <div className="min-w-0 space-y-1">
            <Label htmlFor="log-filter">事项</Label>
            <Select
              value={"item:" + filter.item}
              onValueChange={(value) => setFilter({ ...filter, item: value.slice(5) })}
            >
              <SelectTrigger id="log-filter">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="item:">全部事项</SelectItem>
                {items.map((item) => (
                  <SelectItem key={item} value={"item:" + item}>
                    {item}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {(["from", "to"] as const).map((key) => (
            <div key={key} className="min-w-0 space-y-1">
              <Label htmlFor={key}>{key === "from" ? "开始日期" : "结束日期"}</Label>
              <Input
                id={key}
                type="date"
                value={filter[key]}
                onChange={(e) => setFilter({ ...filter, [key]: e.target.value })}
              />
            </div>
          ))}
        </div>
        <div className="flex items-center gap-2">
          <Button
            size="sm"
            variant="outline"
            onClick={() => setFilter({ ...filter, ...weekRange(new Date()) })}
          >
            本周
          </Button>
          {limit && (
            <Button
              size="sm"
              variant="ghost"
              onClick={() => setFilter({ ...allLogs, memberName: "" })}
            >
              清空筛选
            </Button>
          )}
        </div>
      </section>
      {invalid ? (
        <FieldHint error>结束日期不能早于开始日期</FieldHint>
      ) : (
        <>
          <section className="space-y-3 rounded-xl bg-muted p-4">
            <div className="flex flex-wrap items-baseline gap-3" aria-live="polite">
              <h2 className="text-headline-md tabular-nums">合计 {duration(summary.minutes)}</h2>
              <span className="text-body-sm text-muted-foreground">
                {summary.rows.length} 条记录
              </span>
            </div>
            {summary.items.length > 1 && (
              <details open={summary.items.length <= 5}>
                <summary className="cursor-pointer text-label-lg">
                  按事项汇总（{summary.items.length}）
                </summary>
                <div className="mt-3 space-y-2">
                  {summary.items.map(([item, total]) => (
                    <button
                      key={item}
                      className="grid w-full cursor-pointer grid-cols-[minmax(0,1fr)_1fr_auto] items-center gap-3 text-left text-body-sm hover:underline"
                      onClick={() => setFilter({ ...filter, item })}
                    >
                      <span className="truncate">{item}</span>
                      <span className="h-1.5 rounded-full bg-background">
                        <span
                          className="block h-full rounded-full bg-primary"
                          style={{ width: (100 * total) / summary.minutes + "%" }}
                        />
                      </span>
                      <span className="tabular-nums">{duration(total)}</span>
                    </button>
                  ))}
                </div>
              </details>
            )}
          </section>
          {summary.rows.length === 0 ? (
            <p className="py-8 text-center text-body-sm text-muted-foreground">
              {limit ? "没有符合筛选条件的工时" : "团队还没有工时记录"}
            </p>
          ) : (
            <ul className="divide-y">
              {summary.rows.map((row) => (
                <li key={row.id} className="flex flex-wrap items-start gap-3 py-4">
                  <div className="min-w-0 flex-1 space-y-1 wrap-anywhere">
                    <div className="text-label-sm text-muted-foreground">
                      <time>{row.date}</time> · {row.memberName}
                      {row.memberId === meId ? "（我）" : ""}
                    </div>
                    <h3 className="text-label-lg">{row.item}</h3>
                    {row.note && (
                      <p className="text-body-sm whitespace-pre-wrap text-muted-foreground">
                        {row.note}
                      </p>
                    )}
                  </div>
                  <div className="space-y-2 text-right">
                    <p className="text-label-lg tabular-nums">{duration(row.minutes)}</p>
                    {row.memberId === meId && (
                      <div>
                        <Button
                          size="sm"
                          variant="ghost"
                          onClick={() => setDraft({ kind: "edit", row })}
                        >
                          编辑
                        </Button>
                        <Button
                          size="sm"
                          variant="destructive"
                          onClick={() => setDraft({ kind: "delete", row })}
                        >
                          删除
                        </Button>
                      </div>
                    )}
                  </div>
                </li>
              ))}
            </ul>
          )}
        </>
      )}
      {draft && (
        <LogDialog
          draft={draft}
          items={items}
          onWrite={onWrite}
          close={() => setDraft(undefined)}
        />
      )}
    </Page>
  );
}

function LogDialog({
  draft,
  items,
  onWrite,
  close,
}: {
  draft: Draft;
  items: string[];
  onWrite: Write;
  close: () => void;
}) {
  const row = draft.kind === "new" ? undefined : draft.row;
  const deleting = draft.kind === "delete";
  const [date, setDate] = useState(() => row?.date ?? calendarDate(new Date()));
  const [item, setItem] = useState(row?.item ?? "");
  const [minutes, setMinutes] = useState(String(row?.minutes ?? ""));
  const [note, setNote] = useState(row?.note ?? "");
  const action = useAction(async () => {
    if (draft.kind === "delete") return onWrite({ id: draft.row.id });
    const body = { date, item, minutes: Number(minutes), note };
    const problem = schemaProblem(timeLogBodySchema, body);
    if (problem) throw new Error(problem);
    return onWrite(row ? { id: row.id, body } : { body });
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{deleting ? "删除工时？" : row ? "编辑工时" : "记录工时"}</DialogTitle>
        <DialogDescription className="wrap-anywhere">
          {deleting
            ? `${date} · ${item} · ${duration(Number(minutes))}，删除后无法恢复。`
            : "团队成员都能看到这条记录。"}
        </DialogDescription>
        <form
          className="space-y-4"
          noValidate
          onSubmit={async (e) => {
            e.preventDefault();
            if (!action.pending && (await action.run())) close();
          }}
        >
          {!deleting && (
            <fieldset disabled={action.pending} className="grid min-w-0 gap-3">
              <div className="space-y-1">
                <Label htmlFor="log-item">事项</Label>
                <Input
                  id="log-item"
                  list="log-items"
                  value={item}
                  onChange={(e) => setItem(e.target.value)}
                />
                <datalist id="log-items">
                  {items.map((value) => (
                    <option key={value} value={value} />
                  ))}
                </datalist>
              </div>
              <div className="grid grid-cols-2 gap-3">
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="log-date">日期</Label>
                  <Input
                    id="log-date"
                    type="date"
                    value={date}
                    onChange={(e) => setDate(e.target.value)}
                  />
                </div>
                <div className="min-w-0 space-y-1">
                  <Label htmlFor="log-minutes">时长（分钟）</Label>
                  <Input
                    id="log-minutes"
                    type="number"
                    inputMode="numeric"
                    value={minutes}
                    onChange={(e) => setMinutes(e.target.value)}
                  />
                </div>
              </div>
              <div className="space-y-1">
                <Label htmlFor="log-note">说明（选填）</Label>
                <Textarea id="log-note" value={note} onChange={(e) => setNote(e.target.value)} />
              </div>
            </fieldset>
          )}
          {action.error && (
            <FieldHint role="alert" error>
              {action.error}
            </FieldHint>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button
              type="submit"
              disabled={action.pending}
              variant={deleting ? "destructive-soft" : "default"}
            >
              {action.pending ? "处理中…" : deleting ? "确认删除" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
