/** 每日站会按成员展示三栏。编辑时保留本地草稿，其他成员提交不会覆盖输入。 */
import {
  type Member,
  type StandupBody,
  type StandupDay,
  type StandupEntry,
  standupBodySchema,
} from "@minibot/protocol/api";
import { useState } from "react";
import { MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

const fields = [
  ["yesterday", "昨天完成", "完成了哪些工作？"],
  ["today", "今天计划", "今天准备做什么？"],
  ["blockers", "阻塞", "需要谁帮忙？没有可留空"],
] as const;

type Save = (body: StandupBody) => Promise<unknown>;

function Editor({
  day,
  entry,
  onSave,
  close,
}: {
  day: string;
  entry: StandupEntry | undefined;
  onSave: Save;
  close: () => void;
}) {
  const [body, setBody] = useState<StandupBody>({
    day,
    yesterday: entry?.yesterday ?? "",
    today: entry?.today ?? "",
    blockers: entry?.blockers ?? "",
  });
  const action = useAction(async () => {
    const problem = schemaProblem(standupBodySchema, body);
    if (problem) throw new Error(problem);
    await onSave(body);
    close();
  });
  return (
    <form
      className="space-y-4 rounded-lg border bg-card p-4"
      onSubmit={(e) => {
        e.preventDefault();
        void action.run();
      }}
    >
      <h2 className="text-headline-sm">我的站会</h2>
      <div className="grid gap-4 md:grid-cols-3">
        {fields.map(([key, label, placeholder]) => (
          <div key={key} className="min-w-0 space-y-2">
            <Label htmlFor={key}>{label}</Label>
            <Textarea
              id={key}
              placeholder={placeholder}
              disabled={action.pending}
              value={body[key]}
              onChange={(e) => {
                action.reset();
                setBody({ ...body, [key]: e.target.value });
              }}
            />
          </div>
        ))}
      </div>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {action.error && (
          <FieldHint role="alert" error>
            {action.error}
          </FieldHint>
        )}
        {entry && (
          <Button type="button" variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
        )}
        <Button type="submit" disabled={action.pending}>
          {action.pending ? "保存中" : entry ? "保存修改" : "提交站会"}
        </Button>
      </div>
    </form>
  );
}

/** 历史日期只读。切换日期时调用方按日期重新挂载，避免把草稿带到另一天。 */
export function StandupsView({
  data,
  meId,
  members,
  onDay,
  onSave,
}: {
  data: StandupDay;
  meId: string;
  members: Member[];
  onDay: (day: string | undefined) => void;
  onSave: Save;
}) {
  const { day, currentDay, entries, timezone } = data;
  const current = day === currentDay;
  const mine = entries.find((e) => e.memberId === meId);
  const [editing, setEditing] = useState(false);
  const submitted = new Set(entries.map((e) => e.memberId));
  const missing = members.filter((m) => !submitted.has(m.id));
  const choose = (value: string) => {
    if (value && value <= currentDay && value >= "0001-01-01")
      onDay(value === currentDay ? undefined : value);
  };
  const previous = new Date(day + "T00:00:00Z");
  previous.setUTCDate(previous.getUTCDate() - 1);
  return (
    <Page
      title="站会"
      description={timezone}
      actions={
        <div className="flex items-center gap-1">
          <Button
            variant="ghost"
            size="sm"
            disabled={day === "0001-01-01"}
            onClick={() => choose(previous.toISOString().slice(0, 10))}
          >
            前一天
          </Button>
          <Input
            type="date"
            aria-label="站会日期"
            min="0001-01-01"
            max={currentDay}
            value={day}
            onChange={(e) => choose(e.target.value)}
          />
          <Button variant="outline" size="sm" disabled={current} onClick={() => onDay(undefined)}>
            今天
          </Button>
        </div>
      }
    >
      {current && (!mine || editing) && (
        <Editor day={day} entry={mine} onSave={onSave} close={() => setEditing(false)} />
      )}
      <section>
        <div className="space-y-2 border-b pb-4">
          <h2 className="text-headline-md">已提交 {entries.length} 人</h2>
          {current && (
            <p className="text-body-sm wrap-anywhere text-muted-foreground">
              {missing.length
                ? "未提交（" + missing.length + "） " + missing.map((m) => m.name).join("、")
                : "全员已提交"}
            </p>
          )}
        </div>
        {!entries.length && (
          <p className="py-10 text-center text-body-sm text-muted-foreground">
            {current ? "今天还没有人提交站会" : "这一天没有站会记录"}
          </p>
        )}
        {entries.map((entry) => (
          <article key={entry.memberId} className="space-y-4 border-b py-5">
            <header className="flex items-center gap-2">
              <MemberAvatar member={{ id: entry.memberId, name: entry.name }} />
              <h3 className="text-headline-sm wrap-anywhere">{entry.name}</h3>
              {entry === mine && <span className="text-label-md text-muted-foreground">我</span>}
              {current && entry === mine && !editing && (
                <div className="ml-auto">
                  <Button variant="outline" size="sm" onClick={() => setEditing(true)}>
                    编辑
                  </Button>
                </div>
              )}
            </header>
            <dl className="grid gap-4 md:grid-cols-3">
              {fields.map(([key, label]) => (
                <div key={key} className="min-w-0 space-y-1">
                  <dt
                    className={
                      key === "blockers" && entry.blockers
                        ? "text-label-md text-brand"
                        : "text-label-md text-muted-foreground"
                    }
                  >
                    {label}
                  </dt>
                  <dd className="text-body-md wrap-anywhere whitespace-pre-wrap">
                    {entry[key] || "无"}
                  </dd>
                </div>
              ))}
            </dl>
          </article>
        ))}
      </section>
    </Page>
  );
}
