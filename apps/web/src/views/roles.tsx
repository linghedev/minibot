/** 团队分工。搜索结果沿用目录卡片，方便直接核对职责和排除项。待办独立于搜索结果。 */
import {
  type ApiBody,
  type RoleHandoff,
  type TeamRole,
  roleSchema,
  handoffSchema,
  searchRoles,
  roleWarning,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { BotAvatar, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, FieldHint } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { zh } from "#lib/text/spacing.ts";

type Props = {
  entries: TeamRole[];
  pending: RoleHandoff[];
  save: (entry: TeamRole, body: ApiBody<"PUT /api/roles/:kind/:id">) => Promise<void>;
  assign: (body: ApiBody<"POST /api/role-handoffs">) => Promise<void>;
  finish: (id: string) => Promise<void>;
};
const fields = [
  ["owns", "负责", "版本发布、更新日志"],
  ["skills", "擅长", "竞品整理、数据分析"],
  ["avoid", "不接", "线上值班"],
] as const;

function Editor({
  entry,
  save,
  close,
}: {
  entry: TeamRole;
  save: Props["save"];
  close: () => void;
}) {
  const { owns = "", skills = "", avoid = "" } = entry.role ?? {};
  const [body, set] = useState({ owns, skills, avoid });
  const action = useAction(async () => {
    const problem = schemaProblem(roleSchema, body);
    if (problem) throw new Error(problem);
    await save(entry, body);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{zh`编辑${entry.name}的分工`}</DialogTitle>
        </DialogHeader>
        {fields.map(([key, label, example]) => (
          <div key={key} className="grid gap-2">
            <Label htmlFor={key}>{label}</Label>
            <Input
              id={key}
              placeholder={example}
              value={body[key]}
              onChange={(e) => set({ ...body, [key]: e.target.value })}
            />
          </div>
        ))}
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <DialogFooter>
          <Button variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
          <Button disabled={action.pending} onClick={() => void action.run()}>
            {action.pending ? "保存中…" : "保存"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function Assignment({
  members,
  assign,
  close,
  initial,
}: {
  members: TeamRole[];
  assign: Props["assign"];
  close: () => void;
  initial: string;
}) {
  const [memberId, choose] = useState(initial);
  const [task, set] = useState("");
  const entry = members.find((m) => m.id === memberId);
  const warning = entry && roleWarning(entry, task);
  const action = useAction(async () => {
    const body = { memberId, task };
    const problem = schemaProblem(handoffSchema, body);
    if (problem) throw new Error(problem);
    await assign(body);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>分派团队待办</DialogTitle>
        </DialogHeader>
        <Input
          aria-label="待办内容"
          placeholder="要做什么？"
          value={task}
          onChange={(e) => set(e.target.value)}
        />
        <Select value={memberId} onValueChange={choose}>
          <SelectTrigger aria-label="交给成员">
            <SelectValue placeholder="交给哪位成员？" />
          </SelectTrigger>
          <SelectContent>
            {members.map((m) => (
              <SelectItem key={m.id} value={m.id}>
                {m.name}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        {warning && (
          <p role="status" className="text-body-sm text-attention wrap-anywhere">
            {warning}，仍可分派。
          </p>
        )}
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <DialogFooter>
          <Button disabled={action.pending} onClick={() => void action.run()}>
            {action.pending ? "分派中…" : warning ? "仍然分派" : "分派"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** 待办完成后从团队列表移除。Bot 的任务从原对话发送。 */
export function RolesView({ entries, pending, save, assign, finish }: Props) {
  const paths = usePaths();
  const [query, search] = useState("");
  const [editing, edit] = useState<TeamRole>();
  const [target, select] = useState<string>();
  const done = useAction(finish);
  const members = entries.filter((e) => e.kind === "member");
  const results = searchRoles(entries, query);
  return (
    <Page title="分工" actions={<Button onClick={() => select("")}>分派待办</Button>}>
      <Input
        type="search"
        aria-label="搜索分工"
        placeholder="搜索姓名或事情，例如「谁负责发布」「哪个 Bot 做竞品整理」"
        value={query}
        onChange={(e) => search(e.target.value)}
      />
      {pending.length > 0 && (
        <section className="grid gap-3" aria-live="polite">
          <h2 className="text-headline-sm">团队待办 · {pending.length}</h2>

          {pending.map((item) => (
            <div key={item.id} className="flex items-center gap-3 border-b pb-3">
              <div className="min-w-0 flex-1 wrap-anywhere">
                <p className="text-body-sm">{item.task}</p>
                <p className="text-label-sm text-muted-foreground">{zh`${item.sender}交给${members.find((m) => m.id === item.memberId)?.name ?? "已移除成员"}`}</p>
              </div>
              <Button
                size="sm"
                variant="outline"
                disabled={done.pending}
                onClick={() => void done.run(item.id)}
              >
                完成
              </Button>
            </div>
          ))}
          {done.error && <FieldHint error>{done.error}</FieldHint>}
        </section>
      )}
      {!results.length && (
        <p role="status" className="text-body-sm text-muted-foreground">
          没有匹配的分工，试试更短的关键词。
        </p>
      )}
      <div className="grid gap-4 lg:grid-cols-2">
        {results.map((entry) => {
          const { kind, id, name, role } = entry;
          return (
            <article
              key={kind + id}
              className="flex min-w-0 flex-col gap-4 rounded-xl border bg-card p-5 wrap-anywhere"
            >
              <header className="flex items-center gap-3">
                {kind === "bot" ? (
                  <BotAvatar id={id} size={36} />
                ) : (
                  <MemberAvatar member={entry} size={36} />
                )}
                <div className="min-w-0 flex-1">
                  <h2 className="text-label-lg">{name}</h2>
                  <p className="text-label-sm text-muted-foreground">
                    {kind === "bot" ? "Bot" : "成员"}
                  </p>
                </div>
                <Button variant="ghost" size="sm" onClick={() => edit(entry)}>
                  编辑
                </Button>
              </header>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-2 text-body-sm">
                {fields.map(([key, label]) => (
                  <div key={key} className="contents">
                    <dt className="text-muted-foreground">{label}</dt>
                    <dd>{role?.[key] || "—"}</dd>
                  </div>
                ))}
              </dl>
              <footer className="mt-auto flex flex-wrap items-center justify-between gap-2 border-t pt-3">
                <span className="text-label-sm text-muted-foreground">
                  {role
                    ? zh`${role.editor}编辑于 ${new Date(role.updatedAt).toLocaleString("zh-CN", { dateStyle: "short", timeStyle: "short" })}`
                    : "尚未填写分工"}
                </span>
                {kind === "member" ? (
                  <Button size="sm" variant="outline" onClick={() => select(id)}>
                    交给此人
                  </Button>
                ) : (
                  <Button asChild size="sm" variant="outline">
                    <Link to={paths.bot(id)}>去对话</Link>
                  </Button>
                )}
              </footer>
            </article>
          );
        })}
      </div>
      {editing && <Editor entry={editing} save={save} close={() => edit(undefined)} />}
      {target !== undefined && (
        <Assignment
          members={members}
          initial={target}
          assign={assign}
          close={() => select(undefined)}
        />
      )}
    </Page>
  );
}
