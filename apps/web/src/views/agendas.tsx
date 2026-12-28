/** 团队议程列表和会议中的操作。草稿留在表单里，其他成员更新时按议程和讨论项的标识保留当前展开位置。 */
import {
  agendaChangeSchema,
  createAgendaSchema,
  type Agenda,
  type AgendaChange,
  type CreateAgenda,
  type Member,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Page, EmptyState } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  agendas: Agenda[];
  members: Member[];
  onCreate: (body: CreateAgenda) => Promise<Agenda>;
  onChange: (id: string, change: AgendaChange) => Promise<unknown>;
};
const labels = { pending: "待讨论", discussed: "已讨论", skipped: "已跳过" };
const dateFormat = new Intl.DateTimeFormat("zh-CN", { dateStyle: "long", timeStyle: "short" });

function NewAgenda({
  members,
  onCreate,
  onCancel,
}: {
  members: Member[];
  onCreate: Props["onCreate"];
  onCancel: () => void;
}) {
  const save = useAction(async (data: FormData) => {
    const body = {
      title: String(data.get("title")),
      startsAt: new Date(String(data.get("time"))).getTime() || 0,
      memberIds: data.getAll("member").map(String),
    };
    const error = schemaProblem(createAgendaSchema, body);
    if (error) throw new Error(error);
    await onCreate(body);
  });
  return (
    <Card>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          void save.run(new FormData(e.currentTarget));
        }}
      >
        <fieldset disabled={save.pending} className="space-y-4 text-body-sm">
          <div className="grid gap-3 sm:grid-cols-2">
            <label className="space-y-1">
              会议主题
              <Input name="title" placeholder="例如，版本发布讨论" required />
            </label>
            <label className="space-y-1">
              会议时间
              <Input name="time" type="datetime-local" required />
            </label>
          </div>
          <fieldset>
            <legend className="mb-2">参与人</legend>
            <div className="flex max-h-40 flex-wrap gap-3 overflow-auto">
              {members.map((m) => (
                <label
                  key={m.id}
                  title={m.email}
                  className="flex cursor-pointer items-center gap-2 wrap-anywhere"
                >
                  <input
                    type="checkbox"
                    name="member"
                    value={m.id}
                    defaultChecked={members.length === 1}
                  />
                  {m.name}
                </label>
              ))}
            </div>
          </fieldset>
          {save.error && (
            <p role="alert" className="text-destructive">
              {save.error}
            </p>
          )}
          <div className="flex justify-end gap-2">
            <Button type="button" variant="ghost" onClick={onCancel}>
              取消
            </Button>
            <Button type="submit">{save.pending ? "正在创建" : "创建议程"}</Button>
          </div>
        </fieldset>
      </form>
    </Card>
  );
}

function Meeting({
  agenda: a,
  onChange,
  open,
  toggle,
}: {
  agenda: Agenda;
  onChange: Props["onChange"];
  open: boolean;
  toggle: () => void;
}) {
  const [adding, setAdding] = useState(false);
  const save = useAction(async (change: AgendaChange) => {
    const error = schemaProblem(agendaChangeSchema, change);
    if (error) throw new Error(error);
    await onChange(a.id, change);
  });
  const total = a.items.reduce((sum, item) => sum + item.minutes, 0);
  const pending = a.items.filter((item) => item.status === "pending").length;
  return (
    <Card>
      <button
        type="button"
        aria-expanded={open}
        className="flex cursor-pointer items-center gap-3 text-left"
        onClick={toggle}
      >
        <div className="min-w-0 flex-1 space-y-1">
          <h3 className="text-title wrap-anywhere">{a.title}</h3>
          <div className="flex flex-wrap gap-x-4 text-body-sm text-muted-foreground">
            <span>{dateFormat.format(a.startsAt)}</span>
            <span>
              {a.items.length} 项 · {total} 分钟
            </span>
            {!a.closed && pending > 0 && <span className="text-brand">{pending} 项待讨论</span>}
          </div>
        </div>
        <Icon name={open ? "chevron-down" : "chevron-right"} />
      </button>
      {open && (
        <>
          <p className="text-body-sm wrap-anywhere text-muted-foreground">
            参与人　{a.participants.map((m) => m.name).join("、")}
          </p>
          <ol className="divide-y border-y">
            {a.items.map((item, i) => (
              <li key={item.id} className="flex gap-3 py-4">
                <span className="text-body-md text-muted-foreground tabular-nums">{i + 1}.</span>
                <div className="min-w-0 flex-1 space-y-2">
                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                    <h4 className="text-title wrap-anywhere">{item.title}</h4>
                    <span className="text-body-sm text-muted-foreground">{item.minutes} 分钟</span>
                    <span
                      className={
                        item.status === "discussed"
                          ? "text-label-md text-brand"
                          : "text-label-md text-muted-foreground"
                      }
                    >
                      {labels[item.status]}
                    </span>
                  </div>
                  {item.description && (
                    <p className="text-body-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                      {item.description}
                    </p>
                  )}
                  {!a.closed && (
                    <fieldset disabled={save.pending} className="flex flex-wrap items-center gap-1">
                      {item.status === "pending" ? (
                        <>
                          <Button
                            size="sm"
                            variant="outline"
                            onClick={() =>
                              void save.run({
                                action: "status",
                                itemId: item.id,
                                status: "discussed",
                              })
                            }
                          >
                            <Icon name="check" />
                            标为已讨论
                          </Button>
                          <Button
                            size="sm"
                            variant="ghost"
                            onClick={() =>
                              void save.run({
                                action: "status",
                                itemId: item.id,
                                status: "skipped",
                              })
                            }
                          >
                            跳过
                          </Button>
                        </>
                      ) : (
                        <Button
                          size="sm"
                          variant="outline"
                          onClick={() =>
                            void save.run({ action: "status", itemId: item.id, status: "pending" })
                          }
                        >
                          恢复待讨论
                        </Button>
                      )}
                      <div className="ml-auto flex">
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={"上移：" + item.title}
                          title="上移"
                          disabled={i === 0}
                          onClick={() =>
                            void save.run({ action: "move", itemId: item.id, direction: "up" })
                          }
                        >
                          <Icon name="chevron-down" className="rotate-180" />
                        </Button>
                        <Button
                          size="icon-sm"
                          variant="ghost"
                          aria-label={"下移：" + item.title}
                          title="下移"
                          disabled={i === a.items.length - 1}
                          onClick={() =>
                            void save.run({ action: "move", itemId: item.id, direction: "down" })
                          }
                        >
                          <Icon name="chevron-down" />
                        </Button>
                      </div>
                    </fieldset>
                  )}
                </div>
              </li>
            ))}
          </ol>
          {!a.items.length && !adding && (
            <p className="text-body-sm text-muted-foreground">还没有讨论项</p>
          )}
          {adding && !a.closed ? (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                if (
                  await save.run({
                    action: "add",
                    title: String(data.get("title")),
                    minutes: Number(data.get("minutes")),
                    description: String(data.get("description")),
                  })
                )
                  setAdding(false);
              }}
            >
              <fieldset disabled={save.pending} className="space-y-3 text-body-sm">
                <div className="flex flex-wrap gap-3">
                  <label className="min-w-40 flex-1 space-y-1">
                    讨论项
                    <Input name="title" required />
                  </label>
                  <label className="w-32 space-y-1">
                    预计时长（分钟）
                    <Input type="number" name="minutes" defaultValue={10} required />
                  </label>
                </div>
                <label className="block space-y-1">
                  说明
                  <Textarea name="description" placeholder="需要讨论的问题或背景（选填）" />
                </label>
                <div className="flex justify-end gap-2">
                  <Button
                    variant="ghost"
                    type="button"
                    onClick={() => {
                      save.reset();
                      setAdding(false);
                    }}
                  >
                    取消
                  </Button>
                  <Button type="submit">{save.pending ? "正在添加" : "添加"}</Button>
                </div>
              </fieldset>
            </form>
          ) : (
            <div className="flex flex-wrap justify-between gap-2">
              {!a.closed && (
                <Button variant="outline" disabled={save.pending} onClick={() => setAdding(true)}>
                  <Icon name="plus" />
                  添加讨论项
                </Button>
              )}
              <Button
                variant="ghost"
                disabled={save.pending}
                onClick={() => void save.run({ action: "close", closed: !a.closed })}
              >
                {a.closed ? "重新打开议程" : "结束会议"}
              </Button>
            </div>
          )}
          {save.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {save.error}
            </p>
          )}
        </>
      )}
    </Card>
  );
}

/** 按是否已结束分组，会议开始后仍可补充和调整讨论项。 */
export function AgendasView({ agendas, members, onCreate, onChange }: Props) {
  const [creating, setCreating] = useState(false);
  const [active, setActive] = useState<string | null>(
    () => agendas.find((a) => !a.closed)?.id ?? null,
  );
  const current = agendas.filter((a) => !a.closed);
  const past = agendas.filter((a) => a.closed).toReversed();
  const selected = active;
  function renderMeeting(a: Agenda) {
    return (
      <Meeting
        key={a.id}
        agenda={a}
        open={selected === a.id}
        toggle={() => setActive(selected === a.id ? null : a.id)}
        onChange={onChange}
      />
    );
  }
  return (
    <Page
      narrow
      title="议程"
      actions={
        !creating && (
          <Button onClick={() => setCreating(true)}>
            <Icon name="plus" />
            新建议程
          </Button>
        )
      }
    >
      {creating && (
        <NewAgenda
          members={members}
          onCancel={() => setCreating(false)}
          onCreate={async (body) => {
            const a = await onCreate(body);
            setActive(a.id);
            setCreating(false);
            return a;
          }}
        />
      )}
      {current.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-headline-md">未结束</h2>
          {current.map(renderMeeting)}
        </section>
      )}
      {!agendas.length && !creating && (
        <EmptyState botId="agendas" title="暂无待开的会议">
          新建议程，和团队一起列出要讨论的事项。
        </EmptyState>
      )}
      {past.length > 0 && (
        <section className="space-y-3">
          <h2 className="text-headline-md">历史议程</h2>
          {past.map(renderMeeting)}
        </section>
      )}
    </Page>
  );
}
