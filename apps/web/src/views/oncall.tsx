/** 团队值班表。概览始终显示团队安排，交接备注随班次保存，历史记录折叠在列表后。 */
import {
  oncallChangeSchema,
  type Member,
  type OncallChange,
  type OncallRoster,
  type OncallShift,
} from "@minibot/protocol/api";
import { useState } from "react";
import { MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { firstOpenDay, rosterSections } from "./oncall.logic.ts";

type Props = {
  roster: OncallRoster;
  members: Member[];
  me: string;
  onChange: (change: OncallChange) => Promise<unknown>;
};
type Editor = { kind: "schedule" } | { kind: "assign" | "note" | "cancel"; shift: OncallShift };
const titles = { schedule: "安排值班", assign: "改派值班", note: "交接备注", cancel: "取消班次" };
function dates({ start, end }: OncallShift) {
  return start === end ? start : `${start} 至 ${end}`;
}

function ShiftDialog({
  editor,
  close,
  roster,
  members,
  me,
  onChange,
}: Props & { editor: Editor; close: () => void }) {
  const shift = editor.kind === "schedule" ? undefined : editor.shift;
  const options = members.filter((m) => m.id !== shift?.memberId);
  const [memberId, setMember] = useState(shift ? (options[0]?.id ?? "") : me);
  const [start, setStart] = useState(() => firstOpenDay(roster));
  const [end, setEnd] = useState("");
  const [note, setNote] = useState(shift?.note ?? "");
  function change(): OncallChange {
    switch (editor.kind) {
      case "schedule":
        return { kind: "schedule", memberId, start, end: end || start };
      case "note":
        return { kind: "note", id: editor.shift.id, note };
      case "assign":
        return { kind: "assign", id: editor.shift.id, from: editor.shift.memberId, memberId };
      case "cancel":
        return { kind: "cancel", id: editor.shift.id, from: editor.shift.memberId };
    }
  }
  const save = useAction(async () => {
    const body = change();
    const problem = schemaProblem(oncallChangeSchema, body);
    if (problem) throw new Error(problem);
    await onChange(body);
  });
  const cancel = editor.kind === "cancel";
  const overlap =
    editor.kind === "schedule" && start
      ? roster.shifts.find((s) => s.start <= (end || start) && s.end >= start)
      : undefined;
  const name = (id: string) => members.find((m) => m.id === id)?.name;
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{titles[editor.kind]}</DialogTitle>
          <DialogDescription>
            {shift ? (
              <>
                {name(shift.memberId)} · {dates(shift)}
              </>
            ) : (
              <>按 {roster.timezone} 排班，包含结束当天。</>
            )}
          </DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onChange={save.reset}
          onSubmit={async (e) => {
            e.preventDefault();
            if (await save.run()) close();
          }}
        >
          {(editor.kind === "assign" || editor.kind === "schedule") && (
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="assignee">{shift ? "改派给" : "值班人"}</Label>
              <Select
                value={memberId}
                onValueChange={(v) => {
                  save.reset();
                  setMember(v);
                }}
              >
                <SelectTrigger id="assignee">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {options.map((m) => (
                    <SelectItem key={m.id} value={m.id}>
                      {m.name} · {m.email}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {editor.kind === "schedule" && (
            <div className="grid min-w-0 gap-3 sm:grid-cols-2">
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor="start">开始日期</Label>
                <Input
                  id="start"
                  type="date"
                  min={roster.today}
                  value={start}
                  onChange={(e) => setStart(e.target.value)}
                />
              </div>
              <div className="grid min-w-0 gap-1.5">
                <Label htmlFor="end">结束日期（单日可留空）</Label>
                <Input
                  id="end"
                  type="date"
                  min={start || roster.today}
                  value={end}
                  onChange={(e) => setEnd(e.target.value)}
                />
              </div>
            </div>
          )}
          {editor.kind === "note" && (
            <Textarea
              aria-label="交接备注"
              placeholder="有哪些问题需要下一班跟进？"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              className="max-h-64"
            />
          )}
          {cancel && <p className="text-body-sm">取消后，这段时间将无人值班。</p>}
          {overlap ? (
            <FieldHint error role="alert">
              {dates(overlap)} 已安排 {name(overlap.memberId)} 值班，请换一个日期。
            </FieldHint>
          ) : (
            save.error && (
              <FieldHint error role="alert">
                {save.error}
              </FieldHint>
            )
          )}
          <DialogFooter>
            <Button variant="ghost" disabled={save.pending} onClick={close}>
              返回
            </Button>
            <Button
              type="submit"
              variant={cancel ? "destructive-soft" : "default"}
              disabled={save.pending || !!overlap}
            >
              {save.pending
                ? "正在保存"
                : cancel
                  ? "确认取消"
                  : editor.kind === "assign"
                    ? "确认改派"
                    : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 交接信息在个人筛选时也可见，排班操作等站内接口成功后再关闭弹窗。 */
export function OncallView(props: Props) {
  const { roster, members, me } = props;
  const [mine, setMine] = useState(false);
  const [editor, edit] = useState<Editor>();
  const { today, timezone } = roster;
  const { previous, current, next, upcoming, past } = rosterSections(roster, mine ? me : undefined);
  const directory = new Map(members.map((m) => [m.id, m]));
  function summary(label: string, shift: OncallShift | undefined) {
    const member = shift && directory.get(shift.memberId);
    return (
      <section className="min-w-0 space-y-3 p-5">
        <h2 className="text-label-lg text-muted-foreground">{label}</h2>
        {shift ? (
          <div className="flex items-center gap-3">
            <MemberAvatar member={member} size={40} />
            <div className="min-w-0">
              <p className="text-title font-semibold wrap-anywhere">{member?.name}</p>
              <p className="text-body-sm text-muted-foreground">{dates(shift)}</p>
            </div>
          </div>
        ) : (
          <p className="text-title">尚未安排</p>
        )}
      </section>
    );
  }
  function handover(shift: OncallShift) {
    return (
      <div className="space-y-1 text-body-sm">
        <p className="text-label-md text-muted-foreground">
          {directory.get(shift.memberId)?.name} · {dates(shift)}
        </p>
        <p className="whitespace-pre-wrap wrap-anywhere">{shift.note || "还没有交接备注"}</p>
      </div>
    );
  }
  function row(shift: OncallShift) {
    const member = directory.get(shift.memberId);
    return (
      <li className="space-y-2 py-4" key={shift.id}>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex min-w-0 items-center gap-3">
            <MemberAvatar member={member} size={32} />
            <div className="min-w-0">
              <p className="text-body-md font-medium wrap-anywhere">
                {member?.name}{" "}
                {shift === current && <span className="ml-1 text-label-md text-brand">值班中</span>}
              </p>
              <p className="text-body-sm text-muted-foreground">{dates(shift)}</p>
            </div>
          </div>
          {shift.start > today ? (
            <div className="flex gap-1">
              {members.length > 1 && (
                <Button size="sm" variant="outline" onClick={() => edit({ kind: "assign", shift })}>
                  改派
                </Button>
              )}
              <Button
                size="sm"
                variant="destructive"
                onClick={() => edit({ kind: "cancel", shift })}
              >
                取消班次
              </Button>
            </div>
          ) : (
            shift.memberId === me && (
              <Button variant="outline" size="sm" onClick={() => edit({ kind: "note", shift })}>
                {shift.note ? "编辑交接" : "写交接"}
              </Button>
            )
          )}
        </div>
        {shift.note && (
          <p className="ml-11 text-body-sm whitespace-pre-wrap wrap-anywhere">{shift.note}</p>
        )}
      </li>
    );
  }
  return (
    <Page
      narrow
      title="值班"
      description={
        <>
          {today} · {timezone}
        </>
      }
      actions={
        <Button onClick={() => edit({ kind: "schedule" })}>
          <Icon name="plus" />
          安排值班
        </Button>
      }
    >
      <div className="divide-y rounded-xl border bg-card">
        <div className="grid divide-y sm:grid-cols-2 sm:divide-x sm:divide-y-0">
          {summary("今天值班", current)}
          {summary("下一班", next)}
        </div>
        {previous && (
          <section className="space-y-2 p-5">
            <h2 className="text-label-lg font-medium">上一班交接</h2>
            {handover(previous)}
          </section>
        )}
        {mine && current?.note && current.memberId !== me && next?.memberId === me && (
          <section className="space-y-2 p-5">
            <h2 className="text-label-lg font-medium">本班交接</h2>
            {handover(current)}
          </section>
        )}
      </div>
      <section>
        <div className="flex items-center justify-between gap-2 border-b pb-3">
          <h2 className="text-title font-semibold">班次安排</h2>
          <div className="flex items-center gap-2">
            <Label htmlFor="mine">只看我的班次</Label>
            <Switch id="mine" checked={mine} onCheckedChange={setMine} />
          </div>
        </div>
        {upcoming.length ? (
          <ul className="divide-y">{upcoming.map(row)}</ul>
        ) : (
          <p className="py-8 text-center text-body-sm text-muted-foreground">
            {mine ? "你暂时没有值班安排" : "还没有班次，点击「安排值班」添加"}
          </p>
        )}
        {past.length > 0 && (
          <details className="border-t py-4">
            <summary className="cursor-pointer text-label-lg text-muted-foreground">
              历史班次（{past.length}）
            </summary>
            <ul className="divide-y">{past.map(row)}</ul>
          </details>
        )}
      </section>
      {editor && <ShiftDialog {...props} editor={editor} close={() => edit(undefined)} />}
    </Page>
  );
}
