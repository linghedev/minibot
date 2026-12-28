/** 周月日历与记录页共用一组数据。示例在本页生成，只有正式记录可以修改。 */
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router";
import {
  calendarBodySchema,
  type CalendarBody,
  type CalendarRecord,
  type Routine,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogDescription, DialogTitle } from "#components/ui/dialog.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { usePaths } from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import {
  calendarDays,
  dateKey,
  examples,
  workload,
  overdue,
  planned,
  shift,
  type Entry,
} from "./calendar.logic.ts";

const kinds = { todo: "待办", content: "内容排期", routine: "例行任务" };
type Person = { id: string; name: string };
type Save = (input: CalendarBody | { id: string; done: boolean }) => Promise<CalendarRecord>;
const weekdays = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
function short(day: string) {
  return Number(day.slice(5, 7)) + "月" + Number(day.slice(8)) + "日";
}
function status(item: Entry, today: string) {
  if (item.kind === "routine")
    return item.times[0] + (item.times.length > 1 ? " 起 · " + workload([item]).label + " 次" : "");
  return item.done
    ? "已完成"
    : overdue(item, today)
      ? "已逾期"
      : item.kind === "todo"
        ? "待办"
        : "内容排期";
}
function Choice({
  value,
  label,
  options,
  onChange,
}: {
  value: string;
  label: string;
  options: Map<string, string>;
  onChange: (v: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {[...options].map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
function Editor({
  day,
  owners,
  initial,
  onSave,
  onCreated,
}: {
  day: string;
  owners: Map<string, string>;
  initial: string;
  onSave: Save;
  onCreated: (r: CalendarRecord) => void;
}) {
  const [owner, setOwner] = useState(initial);
  const [kind, setKind] = useState("todo");
  const save = useAction(async (data: FormData) => {
    const result = calendarBodySchema.safeParse({
      title: data.get("title"),
      note: data.get("note"),
      day: data.get("day"),
      kind,
      owner,
    });
    if (!result.success) throw new Error(result.error.issues[0]?.message);
    onCreated(await onSave(result.data));
  });
  return (
    <>
      <DialogTitle>新建事项</DialogTitle>
      <DialogDescription>团队成员都能看到。指派给 Bot 不会自动执行。</DialogDescription>
      <form
        className="grid gap-3 text-label-md"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run(new FormData(e.currentTarget));
        }}
      >
        <label className="grid gap-1">
          标题
          <Input name="title" required maxLength={120} />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <div className="grid gap-1">
            类型
            <Choice
              label="类型"
              value={kind}
              onChange={setKind}
              options={
                new Map([
                  ["todo", "待办"],
                  ["content", "内容排期"],
                ])
              }
            />
          </div>
          <label className="grid gap-1">
            日期
            <Input type="date" required name="day" defaultValue={day} />
          </label>
        </div>
        <div className="grid gap-1">
          负责人
          <Choice label="负责人" value={owner} options={owners} onChange={setOwner} />
        </div>
        <label className="grid gap-1">
          备注
          <Textarea name="note" maxLength={2000} />
        </label>
        {save.error && (
          <p role="alert" className="text-destructive">
            {save.error}
          </p>
        )}
        <Button type="submit" className="justify-self-end" disabled={save.pending}>
          {save.pending ? "正在创建" : "创建"}
        </Button>
      </form>
    </>
  );
}
function RecordView({
  item,
  name,
  onSave,
}: {
  item: CalendarRecord | undefined;
  name: string;
  onSave: Save;
}) {
  const paths = usePaths();
  const save = useAction(onSave);
  return (
    <Page
      narrow
      title={item ? kinds[item.kind] + "记录" : "找不到这条记录"}
      actions={
        <Button variant="outline" asChild>
          <Link to={paths.calendar}>返回日历</Link>
        </Button>
      }
    >
      {item && (
        <section className="grid gap-4 rounded-xl border bg-card p-5 text-body-sm">
          <h2 className="text-headline-md wrap-anywhere">{item.title}</h2>
          <p>
            {item.day} · {name} · {item.done ? "已完成" : "未完成"}
          </p>
          <p className="whitespace-pre-wrap wrap-anywhere">{item.note || "无备注"}</p>
          {item.id.startsWith("sample-") ? (
            <p>示例记录，仅供预览</p>
          ) : (
            <Button
              className="justify-self-start"
              disabled={save.pending}
              onClick={() => void save.run({ id: item.id, done: !item.done })}
            >
              {save.pending ? "正在保存" : item.done ? "重新打开" : "标记完成"}
            </Button>
          )}
          {save.error && <p role="alert">{save.error}</p>}
        </section>
      )}
    </Page>
  );
}

/** 负责人按类型和标识筛选，同名成员与 Bot 分开统计。 */
export function CalendarView({
  members,
  bots,
  records,
  routines,
  onSave,
}: {
  members: Person[];
  bots: Person[];
  records: CalendarRecord[];
  routines: Routine[];
  onSave: Save;
}) {
  const paths = usePaths();
  const [params, setParams] = useSearchParams();
  const today = dateKey(new Date(useNow(true)));
  const [anchor, setAnchor] = useState(today);
  const [month, setMonth] = useState(false);
  const [filter, setFilter] = useState("all");
  const [samples, setSamples] = useState(records.length === 0);
  const [showLate, setShowLate] = useState(false);
  const [selected, select] = useState<Entry>();
  const [draft, create] = useState<string>();
  const owners = new Map<string, string>();
  for (const m of members) owners.set("member:" + m.id, m.name);
  for (const b of bots) owners.set("bot:" + b.id, b.name + " · Bot");
  const member = "member:" + members[0]?.id;
  const demo = examples(today, member, bots[0] ? "bot:" + bots[0].id : member);
  const days = useMemo(() => calendarDays(anchor, month), [anchor, month]);
  const plans = useMemo(
    () =>
      routines
        .flatMap((r) => planned(r, days))
        .toSorted((a, b) => a.times[0]!.localeCompare(b.times[0]!)),
    [routines, days],
  );
  const ownerName = (id: string) => owners.get(id) ?? "负责人已移除";
  const source = params.get("record");
  if (source) {
    const item = [...records, ...demo].find((r) => r.id === source);
    return <RecordView item={item} name={item ? ownerName(item.owner) : ""} onSave={onSave} />;
  }
  const entries = [...records, ...(samples ? demo : []), ...plans].filter(
    (e) => filter === "all" || e.owner === filter,
  );
  const visible = entries.filter((e) => days.includes(e.day));
  const total = workload(visible);
  const late = entries
    .filter((e) => overdue(e, today))
    .toSorted((a, b) => a.day.localeCompare(b.day));
  const move = (n: number) => setAnchor(month ? shift(anchor, 0, n) : shift(anchor, n * 7));
  const period = month ? "月" : "周";
  return (
    <Page
      title="日历"
      actions={
        <Button onClick={() => create(days.includes(today) ? today : anchor)}>
          <Icon name="plus" />
          新建事项
        </Button>
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1">
          <Button variant="outline" size="sm" onClick={() => setAnchor(today)}>
            今天
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={"上一" + period}
            onClick={() => move(-1)}
          >
            <Icon className="rotate-180" name="chevron-right" />
          </Button>
          <Button
            variant="ghost"
            size="icon-sm"
            aria-label={"下一" + period}
            onClick={() => move(1)}
          >
            <Icon name="chevron-right" />
          </Button>
          <h2 className="text-headline-md">
            {month
              ? anchor.slice(0, 4) + "年" + Number(anchor.slice(5, 7)) + "月"
              : days[0]!.slice(0, 4) +
                "年" +
                short(days[0]!) +
                " – " +
                (days[6]!.slice(0, 4) !== days[0]!.slice(0, 4) ? days[6]!.slice(0, 4) + "年" : "") +
                short(days[6]!)}
          </h2>
        </div>
        <div className="flex items-center gap-3">
          <div className="w-40">
            <Choice
              label="筛选负责人"
              value={filter}
              onChange={setFilter}
              options={new Map([["all", "所有成员和 Bot"], ...owners])}
            />
          </div>
          <div className="flex rounded-full bg-muted p-1">
            {[false, true].map((m) => (
              <Button
                key={String(m)}
                aria-pressed={month === m}
                size="sm"
                variant="ghost"
                className="aria-pressed:bg-card aria-pressed:text-foreground"
                onClick={() => setMonth(m)}
              >
                {m ? "月" : "周"}
              </Button>
            ))}
          </div>
        </div>
      </div>
      <div className="grid gap-3">
        <div className="flex flex-wrap items-center gap-3 text-label-md text-muted-foreground">
          <span>{total.total ? "当前显示 " + total.label + " 项" : "这段时间没有事项"}</span>
          {late.length > 0 && (
            <button
              className="cursor-pointer text-destructive hover:underline"
              onClick={() => {
                setShowLate(true);
              }}
            >
              逾期 {late.length} 项
            </button>
          )}
          <label className="ml-auto flex items-center gap-1.5">
            <input
              type="checkbox"
              checked={samples}
              onChange={(e) => setSamples(e.target.checked)}
            />
            显示示例待办和排期
          </label>
        </div>
        <div className="grid overflow-hidden rounded-xl border bg-card md:grid-cols-7">
          {weekdays.map((w) => (
            <div
              key={w}
              className="hidden bg-muted px-3 py-2 text-label-md text-muted-foreground md:block"
            >
              {w}
            </div>
          ))}
          {days.map((day, i) => {
            const items = visible.filter((e) => e.day === day);
            const count = workload(items.filter((e) => !e.done));
            return (
              <section
                key={day}
                className={cn(
                  "min-w-0 border-t p-2 md:min-h-64",
                  i % 7 !== 6 && "md:border-r",
                  month && "md:min-h-24",
                  month && day.slice(0, 7) !== anchor.slice(0, 7) && "bg-muted/50",
                  day === today && "bg-selected/40",
                )}
              >
                <button
                  aria-label={day + " 新建事项"}
                  onClick={() => create(day)}
                  className="group mb-1 flex w-full cursor-pointer items-center gap-1 rounded-md text-label-md hover:bg-accent"
                >
                  <span
                    className={cn(
                      "rounded-full px-2 py-1",
                      day === today && "bg-primary text-primary-foreground",
                    )}
                  >
                    {day === today ? (
                      "今天"
                    ) : (
                      <>
                        <span className="md:hidden">{weekdays[i % 7]} </span>
                        {month && !day.endsWith("01") ? Number(day.slice(-2)) : short(day)}
                      </>
                    )}
                  </span>
                  <Icon name="plus" className="hidden group-hover:block" />
                  {count.total > 0 && (
                    <span
                      title="未完成事项和计划执行次数"
                      className={cn(
                        "ml-auto rounded-full px-1.5 text-label-sm text-muted-foreground",
                        count.total >= 3 && "bg-attention-container text-attention",
                      )}
                    >
                      {count.label}
                    </span>
                  )}
                </button>
                <div className="grid gap-1.5">
                  {items.map((e) => (
                    <button
                      key={e.id}
                      onClick={() => select(e)}
                      className={cn(
                        "grid min-w-0 cursor-pointer gap-1 rounded-md border-l-2 bg-muted p-2 text-left hover:bg-accent",
                        month && "gap-0 p-1",
                        e.kind === "content" && "border-attention",
                        e.kind === "routine" && "border-ring",
                        e.done && "opacity-60",
                        overdue(e, today) &&
                          "border-destructive bg-destructive-container text-destructive",
                      )}
                    >
                      <span className="truncate text-label-sm">{status(e, today)}</span>
                      <span
                        className={cn(
                          "text-label-md wrap-anywhere",
                          month && "truncate",
                          e.done && "line-through",
                        )}
                      >
                        {e.title}
                      </span>
                      <span className="truncate text-label-sm text-muted-foreground">
                        {e.id.startsWith("sample-") && "示例 · "}
                        {ownerName(e.owner)}
                      </span>
                    </button>
                  ))}
                </div>
              </section>
            );
          })}
        </div>
        <p className="text-label-sm text-muted-foreground">
          每日数字为未完成事项和计划执行次数，达到 3 项时突出显示。例行任务按本地时间显示。
        </p>
      </div>
      <Dialog
        open={!!draft || !!selected || showLate}
        onOpenChange={(open) => {
          if (!open) {
            setShowLate(false);
            create(undefined);
            select(undefined);
          }
        }}
      >
        <DialogContent className="max-h-[90dvh] overflow-y-auto">
          {showLate && (
            <>
              <DialogTitle>逾期事项</DialogTitle>
              <DialogDescription>按日期从早到晚排列，包含当前视图以外的事项。</DialogDescription>
              {late.map((e) => (
                <button
                  className="grid cursor-pointer gap-1 rounded-md p-2 text-left hover:bg-accent"
                  key={e.id}
                  onClick={() => {
                    setShowLate(false);
                    setAnchor(e.day);
                    select(e);
                  }}
                >
                  <span className="text-label-md wrap-anywhere">{e.title}</span>
                  <span className="text-label-sm text-muted-foreground">
                    {e.id.startsWith("sample-") && "示例 · "}
                    {e.day} · {ownerName(e.owner)}
                  </span>
                </button>
              ))}
            </>
          )}
          {draft && (
            <Editor
              day={draft}
              owners={owners}
              initial={filter === "all" ? member : filter}
              onSave={onSave}
              onCreated={(r) => {
                create(undefined);
                setAnchor(r.day);
                if (filter !== "all") setFilter(r.owner);
              }}
            />
          )}
          {selected && (
            <>
              <DialogTitle className="pr-7 wrap-anywhere">{selected.title}</DialogTitle>
              <DialogDescription>
                {selected.id.startsWith("sample-") && "示例 · "}
                {kinds[selected.kind]} · {selected.day} · {ownerName(selected.owner)}
              </DialogDescription>
              <p className={cn("text-body-sm", overdue(selected, today) && "text-destructive")}>
                {selected.kind === "routine"
                  ? selected.times.join("、") + (selected.more ? " …（仅列前 24 次）" : "")
                  : status(selected, today)}
              </p>
              <p className="whitespace-pre-wrap text-body-sm wrap-anywhere">
                {selected.note || "无备注"}
              </p>
              {selected.kind === "routine" ? (
                <Button asChild>
                  <Link to={paths.botRoutines(selected.owner.slice(4)) + "#" + selected.id}>
                    查看例行任务
                  </Link>
                </Button>
              ) : (
                <Button
                  onClick={() => {
                    setParams({ record: selected.id });
                    select(undefined);
                  }}
                >
                  查看{kinds[selected.kind]}记录
                </Button>
              )}
            </>
          )}
        </DialogContent>
      </Dialog>
    </Page>
  );
}
