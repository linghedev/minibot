/** 事故列表和详情。筛选条件在返回列表时保留，详情按编号读取最新的团队记录。 */
import {
  createIncidentSchema,
  incidentActionSchema,
  type Incident,
  type Member,
  type CreateIncident,
  type IncidentAction,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Page } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { FieldHint, Input, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  incidents: Incident[];
  members: Member[];
  create: (body: CreateIncident) => Promise<Incident>;
  append: (change: { id: string; body: IncidentAction }) => Promise<unknown>;
};
const labels = { all: "全部", active: "处理中", recovered: "已恢复", reviewed: "已复盘" };
const filters = ["all", "active", "recovered", "reviewed"] as const;
const tones = { active: "attention", recovered: "success", reviewed: "default" } as const;
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
const prose = "whitespace-pre-wrap wrap-anywhere text-body-sm";

function localNow() {
  const now = new Date();
  return new Date(now.getTime() - now.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function NewIncident({
  members,
  create,
  cancel,
  open,
}: Pick<Props, "members" | "create"> & { cancel: () => void; open: (id: string) => void }) {
  const [ownerId, setOwner] = useState("");
  const [start] = useState(localNow);
  const save = useAction(async (data: FormData) => {
    const body = {
      title: String(data.get("title")),
      occurredAt: new Date(String(data.get("time"))).getTime(),
      ownerId,
      impact: String(data.get("impact")),
      description: String(data.get("description")),
    };
    const error = schemaProblem(createIncidentSchema, body);
    if (error) throw new Error(error);
    open((await create(body)).id);
  });
  return (
    <Page narrow title="新建事故">
      <form
        className="space-y-5"
        onSubmit={(e) => {
          e.preventDefault();
          void save.run(new FormData(e.currentTarget));
        }}
      >
        <div className="space-y-2">
          <Label htmlFor="title">标题</Label>
          <Input id="title" name="title" placeholder="例如，部分用户无法登录" />
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="space-y-2">
            <Label htmlFor="time">发生时间</Label>
            <Input type="datetime-local" id="time" name="time" defaultValue={start} />
          </div>
          <div className="space-y-2">
            <Label htmlFor="owner">负责人</Label>
            <Select value={ownerId} onValueChange={setOwner}>
              <SelectTrigger id="owner">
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
        </div>
        <div className="space-y-2">
          <Label htmlFor="impact">影响范围</Label>
          <Input id="impact" name="impact" placeholder="哪些用户、服务或地区受到影响" />
        </div>
        <div className="space-y-2">
          <Label htmlFor="description">经过</Label>
          <Textarea
            name="description"
            id="description"
            placeholder="如何发现问题，出现了什么现象"
          />
        </div>
        {save.error && <FieldHint error>{save.error}</FieldHint>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={save.pending} onClick={cancel}>
            取消
          </Button>
          <Button type="submit" disabled={save.pending}>
            {save.pending ? "正在创建" : "创建事故"}
          </Button>
        </div>
      </form>
    </Page>
  );
}

function Detail({
  incident,
  append,
  back,
}: {
  incident: Incident;
  append: Props["append"];
  back: () => void;
}) {
  const [text, setText] = useState("");
  const [review, setReview] = useState(false);
  const [cause, setCause] = useState("");
  const [improvement, setImprovement] = useState("");
  const save = useAction(async (body: IncidentAction) => {
    const error = schemaProblem(incidentActionSchema, body);
    if (error) throw new Error(error);
    await append({ id: incident.id, body });
    if (body.kind === "note") setText("");
  });
  const { status } = incident;
  return (
    <Page
      narrow
      title="事故详情"
      actions={
        <Button variant="outline" onClick={back}>
          返回列表
        </Button>
      }
    >
      <div className="space-y-3">
        <div className="flex items-start gap-3">
          <Badge variant={tones[status]}>{labels[status]}</Badge>
          <h2 className="text-headline-sm wrap-anywhere">{incident.title}</h2>
        </div>
        <p className="text-body-sm text-muted-foreground">
          发生时间 {date.format(incident.occurredAt)} · 负责人 {incident.owner}
        </p>
        <h3 className="text-label-lg">影响范围</h3>
        <p className={prose}>{incident.impact}</p>
        <h3 className="text-label-lg">经过</h3>
        <p className={prose}>{incident.description}</p>
      </div>
      <section className="space-y-4 border-t pt-5">
        <h2 className="text-headline-sm">处理时间线</h2>
        {!incident.timeline.length && (
          <p className="text-body-sm text-muted-foreground">还没有处理记录</p>
        )}
        <ol className="ml-1 border-l">
          {incident.timeline.map((entry) => (
            <li key={entry.id} className="relative space-y-2 pb-5 pl-5">
              <span className="absolute top-1.5 -left-1 size-2 rounded-full bg-brand" />
              <p className="text-label-md text-muted-foreground">
                {date.format(entry.at)} · {entry.author}
              </p>
              {entry.kind === "note" ? (
                <p className={prose}>{entry.text}</p>
              ) : entry.kind === "recover" ? (
                <p className="text-label-lg">已恢复</p>
              ) : (
                <div className="space-y-2 rounded-md bg-muted p-4">
                  <h3 className="text-label-lg">复盘原因</h3>
                  <p className={prose}>{entry.cause}</p>
                  <h3 className="text-label-lg">后续改进</h3>
                  <p className={prose}>{entry.improvement}</p>
                </div>
              )}
            </li>
          ))}
        </ol>
        {status !== "reviewed" && (
          <div className="space-y-3">
            {review ? (
              <>
                <Label htmlFor="cause">原因</Label>
                <Textarea id="cause" value={cause} onChange={(e) => setCause(e.target.value)} />
                <Label htmlFor="improvement">后续改进</Label>
                <Textarea
                  id="improvement"
                  value={improvement}
                  onChange={(e) => setImprovement(e.target.value)}
                />
                <FieldHint>完成复盘后，事故将只供查阅。</FieldHint>
              </>
            ) : (
              <Textarea
                aria-label="处理记录"
                placeholder="记录采取的措施和结果"
                value={text}
                disabled={save.pending}
                onChange={(e) => setText(e.target.value)}
              />
            )}
            {save.error && <FieldHint error>{save.error}</FieldHint>}
            <div className="flex flex-wrap justify-end gap-2">
              <Button
                variant="outline"
                disabled={save.pending || (!review && !!text.trim())}
                onClick={() => {
                  save.reset();
                  if (status === "active") void save.run({ kind: "recover" });
                  else setReview(!review);
                }}
              >
                {status === "active" ? "标记已恢复" : review ? "取消" : "填写复盘"}
              </Button>
              <Button
                disabled={save.pending}
                onClick={() =>
                  void save.run(
                    review ? { kind: "review", cause, improvement } : { kind: "note", text },
                  )
                }
              >
                {save.pending ? "正在保存" : review ? "完成复盘" : "追加记录"}
              </Button>
            </div>
          </div>
        )}
      </section>
    </Page>
  );
}

/** 新建后打开详情，即使原先的筛选不包含处理中。 */
export function IncidentsView({ incidents, members, create, append }: Props) {
  const [filter, setFilter] = useState<keyof typeof labels>("all");
  const [selected, select] = useState<string>();
  const current = incidents.find((i) => i.id === selected);
  const back = () => select(undefined);
  if (selected === "new")
    return <NewIncident members={members} create={create} cancel={back} open={select} />;
  if (current) return <Detail key={current.id} incident={current} append={append} back={back} />;
  const rows = incidents.filter((i) => filter === "all" || i.status === filter);
  return (
    <Page narrow title="事故" actions={<Button onClick={() => select("new")}>新建事故</Button>}>
      <div className="flex flex-wrap gap-1">
        {filters.map((f) => (
          <Button
            key={f}
            size="sm"
            aria-pressed={filter === f}
            variant={filter === f ? "outline-muted" : "ghost"}
            onClick={() => setFilter(f)}
          >
            {labels[f]}{" "}
            {f === "all" ? incidents.length : incidents.filter((i) => i.status === f).length}
          </Button>
        ))}
      </div>
      {rows.length === 0 ? (
        <p className="py-12 text-center text-body-sm text-muted-foreground">
          {filter === "all" ? "还没有事故记录" : `没有${labels[filter]}的事故`}
        </p>
      ) : (
        <ul className="divide-y border-y">
          {rows.map((i) => (
            <li key={i.id}>
              <button
                className="flex w-full cursor-pointer items-start gap-3 px-2 py-4 text-left hover:bg-accent"
                onClick={() => select(i.id)}
              >
                <Badge variant={tones[i.status]}>{labels[i.status]}</Badge>
                <div className="min-w-0 flex-1 space-y-1">
                  <p className="text-label-lg wrap-anywhere">{i.title}</p>
                  <p className="truncate text-body-sm text-muted-foreground">{i.impact}</p>
                  <p className="text-label-sm text-muted-foreground">
                    {date.format(i.occurredAt)} · {i.owner}
                  </p>
                </div>
              </button>
            </li>
          ))}
        </ul>
      )}
    </Page>
  );
}
