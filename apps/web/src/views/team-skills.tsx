/** 团队共享的任务模板。编辑草稿与运行参数分开保存，重用历史时按参数名匹配当前表单。 */
import {
  teamSkillSchema,
  runTeamSkillSchema,
  type TeamSkill,
  type TeamSkillBody,
  type RunTeamSkillBody,
  type Bot,
} from "@minibot/protocol/api";
import { useRef, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { Card, CardTitle, CardDescription } from "#components/ui/card.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { workspaceProblem, workspaceStatus, WORKSPACE_LABELS } from "#lib/bots/workspace.ts";
import { RUN_STATUS_TEXT } from "#lib/chats/run-result.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  skills: TeamSkill[];
  bots: Bot[];
  onSave: (body: TeamSkillBody, id?: string) => Promise<string>;
  onRun: (id: string, body: RunTeamSkillBody) => Promise<void>;
};
type Draft = { body: TeamSkillBody; id?: string };
const empty: TeamSkillBody = {
  name: "",
  description: "",
  steps: "",
  output: "",
  fields: [],
  botId: "",
};
const fieldClass = "flex min-w-0 flex-col gap-2 text-label-md";

function BotPicker({
  bots,
  value,
  change,
  label,
}: {
  bots: Bot[];
  value: string;
  change: (id: string) => void;
  label: string;
}) {
  return (
    <div className={fieldClass}>
      {label}
      <Select value={value} onValueChange={change}>
        <SelectTrigger aria-label={label}>
          <SelectValue placeholder="选择 Bot" />
        </SelectTrigger>
        <SelectContent>
          {bots.map((bot) => (
            <SelectItem key={bot.id} value={bot.id}>
              {bot.name} · {WORKSPACE_LABELS[workspaceStatus(bot)]}
            </SelectItem>
          ))}
        </SelectContent>
      </Select>
    </div>
  );
}

function Editor({
  draft,
  bots,
  save,
  cancel,
}: {
  draft: Draft;
  bots: Bot[];
  save: Props["onSave"];
  cancel: () => void;
}) {
  const [body, set] = useState(draft.body);
  const nextKey = useRef(draft.body.fields.length);
  const [fields, update] = useState(() => body.fields.map((f, key) => ({ ...f, key })));
  const action = useAction(async () => {
    const data = { ...body, fields: fields.map(({ label, value }) => ({ label, value })) };
    const problem = schemaProblem(teamSkillSchema, data);
    if (problem) throw new Error(problem);
    await save(teamSkillSchema.parse(data), draft.id);
  });
  return (
    <Page
      narrow
      title={draft.id ? "编辑技能" : "保存为团队技能"}
      description="保存后，所有团队成员都可以查看、编辑和运行。"
    >
      <form
        className="flex flex-col gap-5"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run();
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <label className={fieldClass}>
            技能名称
            <Input value={body.name} onChange={(e) => set({ ...body, name: e.target.value })} />
          </label>
          <BotPicker
            bots={bots}
            label="默认 Bot"
            value={body.botId}
            change={(botId) => set({ ...body, botId })}
          />
        </div>
        <label className={fieldClass}>
          说明
          <Input
            value={body.description}
            placeholder="什么时候用这项技能？"
            onChange={(e) => set({ ...body, description: e.target.value })}
          />
        </label>
        <label className={fieldClass}>
          执行步骤
          <Textarea
            value={body.steps}
            placeholder="按顺序写下 Bot 需要做的事"
            onChange={(e) => set({ ...body, steps: e.target.value })}
          />
        </label>
        <label className={fieldClass}>
          期望产出
          <Textarea
            value={body.output}
            placeholder="写明结果要包含什么，以及如何呈现"
            onChange={(e) => set({ ...body, output: e.target.value })}
          />
        </label>
        <div className="flex flex-col gap-3">
          <div className="flex items-center justify-between">
            <h2 className="text-title">运行参数</h2>
            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={() => update([...fields, { label: "", value: "", key: nextKey.current++ }])}
            >
              <Icon name="plus" />
              添加参数
            </Button>
          </div>
          {fields.map((f, i) => (
            <div className="flex items-center gap-2" key={f.key}>
              <Input
                aria-label={"参数名 " + (i + 1)}
                placeholder="参数名，如主题"
                value={f.label}
                onChange={(e) =>
                  update(fields.map((x) => (x === f ? { ...x, label: e.target.value } : x)))
                }
              />
              <Input
                aria-label={"默认值 " + (i + 1)}
                placeholder="默认值，留空则运行时填写"
                value={f.value}
                onChange={(e) =>
                  update(fields.map((x) => (x === f ? { ...x, value: e.target.value } : x)))
                }
              />
              <Button
                type="button"
                variant="ghost"
                size="sm"
                onClick={() => update(fields.filter((x) => x !== f))}
              >
                移除
              </Button>
            </div>
          ))}
        </div>
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <div className="flex justify-end gap-2">
          <Button type="button" variant="ghost" disabled={action.pending} onClick={cancel}>
            取消
          </Button>
          <Button disabled={action.pending} type="submit">
            {action.pending ? "正在保存…" : "保存技能"}
          </Button>
        </div>
      </form>
    </Page>
  );
}

function RunSkill({
  skill,
  bots,
  onRun,
  back,
  edit,
}: {
  skill: TeamSkill;
  bots: Bot[];
  onRun: Props["onRun"];
  back: () => void;
  edit: (copy: boolean) => void;
}) {
  const paths = usePaths();
  const form = useRef<HTMLDivElement>(null);
  const [botId, choose] = useState(skill.botId || bots[0]?.id || "");
  const [fields, set] = useState(skill.fields);
  const bot = bots.find((b) => b.id === botId);
  const issue = bot ? workspaceProblem(bot) : "请选择可用的 Bot";
  const action = useAction(async () => {
    const data = { botId, fields };
    const problem = schemaProblem(runTeamSkillSchema, data);
    if (problem) throw new Error(problem);
    await onRun(skill.id, data);
  });
  return (
    <Page
      narrow
      title={skill.name}
      description={skill.description}
      actions={
        <>
          <Button variant="ghost" onClick={back}>
            返回技能库
          </Button>
          <Button variant="outline" onClick={() => edit(false)}>
            编辑
          </Button>
          <Button variant="outline" onClick={() => edit(true)}>
            复制
          </Button>
        </>
      }
    >
      <Card>
        <details>
          <summary className="cursor-pointer text-label-lg">执行步骤与期望产出</summary>
          <p className="mt-3 text-body-sm whitespace-pre-wrap wrap-anywhere">{skill.steps}</p>
          <p className="mt-3 text-body-sm whitespace-pre-wrap wrap-anywhere">{skill.output}</p>
        </details>
      </Card>
      <div ref={form} className="flex flex-col gap-4">
        {fields.map((f) => {
          const Control = fields.length === 1 || /内容|材料|描述/.test(f.label) ? Textarea : Input;
          return (
            <label className={fieldClass} key={f.label}>
              {f.label}
              <Control
                value={f.value}
                onChange={(e) =>
                  set(fields.map((x) => (x === f ? { ...x, value: e.target.value } : x)))
                }
              />
            </label>
          );
        })}
        <BotPicker bots={bots} label="执行 Bot" value={bot?.id ?? ""} change={choose} />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <FieldHint error={!!action.error}>
            {action.error || issue || "结果会发到这个 Bot 的对话里"}
          </FieldHint>
          <Button disabled={!!issue || action.pending} onClick={() => void action.run()}>
            {action.pending ? "正在发送…" : "运行技能"}
          </Button>
        </div>
      </div>
      <section className="flex flex-col gap-3 border-t pt-5">
        <h2 className="text-title">运行记录 · {skill.history.length}</h2>
        {!skill.history.length && <FieldHint>还没有运行记录</FieldHint>}
        {skill.history.map((h) => (
          <Card key={h.id}>
            <div className="flex flex-wrap items-center gap-3 text-label-md">
              <strong>{RUN_STATUS_TEXT[h.status]}</strong>
              <span>{h.member}</span>
              <span className="text-muted-foreground">
                {new Date(h.at).toLocaleString("zh-CN")}
              </span>
            </div>
            {h.result && (
              <p className="line-clamp-3 text-body-sm whitespace-pre-wrap wrap-anywhere">
                {h.result}
              </p>
            )}
            <div className="flex flex-wrap items-center gap-2">
              <span className="mr-auto text-label-md text-muted-foreground">
                {bots.find((b) => b.id === h.botId)?.name ?? "已删除的 Bot"}
              </span>
              {h.messageId && (
                <Button asChild variant="ghost" size="sm">
                  <Link to={paths.botMessage(h.botId, h.messageId)}>查看结果</Link>
                </Button>
              )}
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  set(skill.fields.map((f) => h.fields.find((p) => p.label === f.label) ?? f));
                  if (bots.some((b) => b.id === h.botId)) choose(h.botId);
                  action.reset();
                  form.current?.scrollIntoView({ block: "center" });
                }}
              >
                复用参数
              </Button>
            </div>
          </Card>
        ))}
      </section>
    </Page>
  );
}

/** 消息草稿仅在首次进入时读取，保存或取消后清除导航附带的正文。 */
export function SkillLibraryView({ skills, bots, onSave, onRun }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [search, filter] = useState("");
  const [id, select] = useState("");
  const [draft, edit] = useState<Draft | undefined>(() => {
    const parsed = teamSkillSchema.safeParse(location.state?.draft);
    return parsed.success ? { body: parsed.data } : undefined;
  });
  const skill = skills.find((s) => s.id === id);
  const close = () => {
    edit(undefined);
    if (location.state) void navigate(location.pathname, { replace: true, state: null });
  };
  if (draft)
    return (
      <Editor
        draft={draft}
        bots={bots}
        cancel={close}
        save={async (body, key) => {
          const saved = await onSave(body, key);
          select(saved);
          close();
          return saved;
        }}
      />
    );
  if (skill)
    return (
      <RunSkill
        key={JSON.stringify([skill.id, skill.fields, skill.botId])}
        skill={skill}
        bots={bots}
        onRun={onRun}
        back={() => select("")}
        edit={(copy) =>
          edit(
            copy
              ? { body: { ...skill, name: skill.name.slice(0, 75) + " 副本" } }
              : { body: skill, id },
          )
        }
      />
    );
  const results = skills.filter((s) =>
    [
      s.name,
      s.description,
      s.steps,
      s.output,
      ...s.fields.map((f) => f.label),
      bots.find((b) => b.id === s.botId)?.name,
    ]
      .join(" ")
      .toLowerCase()
      .includes(search.trim().toLowerCase()),
  );
  return (
    <Page
      title="技能库"
      actions={
        <Button onClick={() => edit({ body: { ...empty, botId: bots[0]?.id ?? "" } })}>
          <Icon name="plus" />
          新建技能
        </Button>
      }
    >
      <Input
        type="search"
        aria-label="搜索技能"
        placeholder="搜索技能、参数或 Bot"
        value={search}
        onChange={(e) => filter(e.target.value)}
      />
      <div className="@container">
        <div className="grid gap-4 @2xl:grid-cols-2 @5xl:grid-cols-3">
          {results.map((s) => (
            <Card key={s.id}>
              <CardTitle className="wrap-anywhere">{s.name}</CardTitle>
              <CardDescription className="line-clamp-3 wrap-anywhere">
                {s.description || s.output}
              </CardDescription>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {s.fields.map((f) => (
                  <span
                    key={f.label}
                    className="rounded-md bg-muted px-2 py-1 text-label-sm text-muted-foreground wrap-anywhere"
                  >
                    {f.label}
                  </span>
                ))}
              </div>
              <div className="mt-auto flex items-center justify-between gap-2 border-t pt-3">
                <span className="truncate text-label-md text-muted-foreground">
                  {bots.find((b) => b.id === s.botId)?.name ?? "运行时选择 Bot"} ·{" "}
                  {s.history.length} 次
                </span>
                <Button variant="outline" size="sm" onClick={() => select(s.id)}>
                  打开技能
                </Button>
              </div>
            </Card>
          ))}
        </div>
      </div>
      {!results.length && (
        <FieldHint>
          {skills.length
            ? "没有匹配的技能，试试其他关键词。"
            : "还没有技能，可以从已完成的 Bot 回复保存。"}
        </FieldHint>
      )}
    </Page>
  );
}
