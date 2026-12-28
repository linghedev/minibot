/** 项目目录、概览和内容选择器。原件仍在团队对话和资料库打开。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  newProjectSchema,
  projectChangeSchema,
  type Project,
  type ProjectItem,
  type ProjectDetail,
  type NewProject,
  type ProjectChange,
  type Bot,
  type Member,
  type CreateChatBody,
} from "@minibot/protocol/api";
import { NewChatDialog } from "#components/bots/create-dialogs.tsx";
import { MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "#components/ui/dialog.tsx";
import { Input, Textarea, Label } from "#components/ui/input.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { fileUrl } from "#lib/files/files.ts";

type Create = (body: NewProject) => Promise<void>;
const colors = ["青色", "紫色", "粉色", "蓝色", "绿色", "橙色"];
const hint = "text-body-sm text-muted-foreground";
const row =
  "flex w-full items-center gap-3 rounded-md px-3 py-2 text-left text-body-sm hover:bg-accent";
function Dot({ color }: { color: number }) {
  return (
    <span
      className="inline-block size-3 shrink-0 rounded-full"
      style={{ backgroundColor: `var(--bot-${color})` }}
    />
  );
}

/** 提交失败时保留名称和颜色。 */
export function NewProjectDialog({ create, close }: { create: Create; close: () => void }) {
  const [name, setName] = useState(""),
    [color, setColor] = useState(4);
  const save = useAction(create);
  const problem = schemaProblem(newProjectSchema, { name, color });
  return (
    <Dialog open onOpenChange={close}>
      <DialogContent aria-describedby={undefined}>
        <DialogTitle>新建项目</DialogTitle>
        <form
          className="space-y-5"
          onSubmit={async (e) => {
            e.preventDefault();
            if (!problem && (await save.run({ name, color }))) close();
          }}
        >
          <div className="space-y-2">
            <Label htmlFor="project-name">项目名称</Label>
            <Input
              id="project-name"
              placeholder="例如，春季版本发布"
              value={name}
              onChange={(e) => setName(e.target.value)}
            />
          </div>
          <fieldset className="space-y-2">
            <legend className="text-label-lg">项目颜色</legend>
            <div className="flex gap-3">
              {colors.map((label, i) => (
                <button
                  key={label}
                  type="button"
                  aria-label={label}
                  aria-pressed={color === i + 1}
                  onClick={() => setColor(i + 1)}
                  className="flex size-7 items-center justify-center rounded-full text-on-outgoing aria-pressed:ring-2 aria-pressed:ring-foreground aria-pressed:ring-offset-2 aria-pressed:ring-offset-card"
                  style={{ backgroundColor: `var(--bot-${i + 1})` }}
                >
                  {color === i + 1 && <Icon name="check" />}
                </button>
              ))}
            </div>
          </fieldset>
          {(save.error || (name && problem)) && (
            <p role="alert" className="text-body-sm text-destructive">
              {save.error || problem}
            </p>
          )}
          <DialogFooter>
            <Button variant="ghost" onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={!!problem || save.pending}>
              {save.pending ? "正在创建" : "创建项目"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 目录保留已归档项目，侧栏仅列出进行中的项目。 */
export function ProjectsView({ projects, create }: { projects: Project[]; create: Create }) {
  const paths = usePaths();
  const [open, setOpen] = useState(false);
  return (
    <Page title="项目" narrow actions={<Button onClick={() => setOpen(true)}>新建项目</Button>}>
      {[false, true].map((archived) => {
        const items = projects.filter((p) => p.archived === archived);
        return (
          <section key={String(archived)} className="space-y-2">
            <h2 className="text-headline-sm">
              {archived ? "已归档" : "进行中"} · {items.length}
            </h2>
            {items.map((p) => (
              <Link key={p.id} className={row} to={paths.project(p.id)}>
                <Dot color={p.color} />
                {p.name}
              </Link>
            ))}
            {!items.length && (
              <p className={hint}>{archived ? "还没有归档项目" : "还没有进行中的项目"}</p>
            )}
          </section>
        );
      })}
      {open && <NewProjectDialog create={create} close={() => setOpen(false)} />}
    </Page>
  );
}

const labels = { chat: "对话", doc: "文档", file: "成果", decision: "最近决策", todo: "待办" };
const sections = ["todo", "decision", "chat", "doc", "file"] as const;
type Panel = "todo" | "decision" | "invite" | "add" | "chat" | ProjectItem;
function itemLabel(item: ProjectItem) {
  return item.kind === "chat" && !item.botId ? "群聊" : labels[item.kind];
}
function Original({ item }: { item: ProjectItem }) {
  const paths = usePaths();
  const style = "min-w-0 flex-1 break-words hover:underline";
  if (item.kind === "file")
    return (
      <a className={style} href={fileUrl(item.fileId)} download>
        {item.title} <Icon name="download" className="inline" />
      </a>
    );
  if (item.kind === "chat" || item.kind === "doc")
    return (
      <Link
        className={style}
        to={
          item.kind === "doc"
            ? paths.doc(item.id)
            : item.botId
              ? paths.bot(item.botId)
              : paths.chat(item.id)
        }
      >
        {item.title}
      </Link>
    );
  return (
    <span
      className={
        item.done
          ? "min-w-0 flex-1 break-words text-muted-foreground line-through"
          : "min-w-0 flex-1 whitespace-pre-wrap break-words"
      }
    >
      {item.title}
    </span>
  );
}

/** 按内容类型展示，未完成的待办排在最前。归档后原件仍可打开。 */
export function ProjectView({
  project,
  projects,
  detail,
  members,
  bots,
  change,
  createChat,
}: {
  project: Project;
  projects: Project[];
  detail: ProjectDetail;
  members: Member[];
  bots: Bot[];
  change: (body: ProjectChange) => Promise<unknown>;
  createChat: (body: CreateChatBody) => Promise<void>;
}) {
  const paths = usePaths();
  const [panel, setPanel] = useState<Panel | null>(null);
  const [draft, setDraft] = useState("");
  const save = useAction(change);
  function show(next: Panel | null) {
    setPanel(next);
    setDraft("");
    save.reset();
  }
  async function apply(body: ProjectChange) {
    if (await save.run(body)) show(null);
  }
  const { archived } = project;
  const team = members.filter((m) => detail.members.includes(m.id));
  const invitees = members.filter((m) => !detail.members.includes(m.id));
  const targets = projects.filter((p) => !p.archived && p.id !== project.id);
  const active = detail.items.filter(
    (i) => (i.kind === "todo" && !i.done) || (i.kind === "chat" && i.running),
  );
  const error = save.error && (
    <p className="text-destructive text-body-sm" role="alert">
      {save.error}
    </p>
  );
  const note =
    panel === "todo" || panel === "decision"
      ? { action: "note" as const, kind: panel, title: draft }
      : null;
  const problem = note && schemaProblem(projectChangeSchema, note);
  const available = detail.available.filter((i) =>
    (itemLabel(i) + i.title).toLowerCase().includes(draft.trim().toLowerCase()),
  );
  return (
    <Page
      title={project.name}
      description={
        <>
          <Dot color={project.color} />{" "}
          <Link className="hover:underline" to={paths.projects}>
            项目
          </Link>{" "}
          · {archived ? "已归档" : `进行中 ${active.length} 项`}
        </>
      }
      actions={
        <>
          <Button
            variant="ghost"
            disabled={save.pending}
            onClick={() => void apply({ action: "archive", archived: !archived })}
          >
            {archived ? "恢复项目" : "归档"}
          </Button>
          {!archived && (
            <>
              <Button variant="outline" onClick={() => show("add")}>
                添加已有内容
              </Button>
              <Button onClick={() => show("chat")}>新建对话</Button>
            </>
          )}
        </>
      }
    >
      {!panel && error}
      <div className="flex flex-wrap items-center gap-3 border-b pb-4">
        <span className={hint}>成员</span>
        {team.map((m) => (
          <span key={m.id} className="flex items-center gap-1.5 text-body-sm">
            <MemberAvatar member={m} size={24} />
            {m.name}
          </span>
        ))}
        {!archived && (
          <Button size="sm" variant="ghost" onClick={() => show("invite")}>
            <Icon name="plus" />
            邀请成员
          </Button>
        )}
      </div>
      {!archived && (
        <p className={hint}>
          对话和资料库仍由全团队共享。项目对话中的 Bot
          会优先参考本项目的决策、待办和资料，回复对全团队可见。
        </p>
      )}
      <div className="grid items-start gap-6 md:grid-cols-2">
        {sections.map((kind) => {
          const items = detail.items.filter((i) => i.kind === kind);
          if (kind === "todo")
            items.sort((a, b) => Number("done" in a && a.done) - Number("done" in b && b.done));
          return (
            <section key={kind} className="min-w-0 space-y-2 border-t pt-4">
              <header className="flex min-h-8 items-center justify-between">
                <h2 className="text-headline-md">
                  {labels[kind]}{" "}
                  <span className="text-label-md text-muted-foreground">{items.length}</span>
                </h2>
                {!archived && (kind === "todo" || kind === "decision") && (
                  <Button variant="outline" size="sm" onClick={() => show(kind)}>
                    {kind === "todo" ? "添加待办" : "记录决策"}
                  </Button>
                )}
              </header>
              {!items.length && (
                <p className={hint}>暂无{kind === "decision" ? "决策" : labels[kind]}</p>
              )}
              {items.map((item) => (
                <div key={item.id} className="flex items-center gap-2 py-1 text-body-sm">
                  {item.kind === "todo" && (
                    <input
                      type="checkbox"
                      aria-label={item.title}
                      checked={item.done}
                      disabled={archived || save.pending}
                      onChange={() => void apply({ action: "done", id: item.id, done: !item.done })}
                    />
                  )}
                  {item.kind === "decision" && (
                    <time className="shrink-0 text-label-md text-muted-foreground">
                      {new Date(item.createdAt).toLocaleDateString("zh-CN")}
                    </time>
                  )}
                  {item.kind === "chat" && (
                    <span className="shrink-0 text-label-md text-muted-foreground">
                      {item.running ? "进行中" : itemLabel(item)}
                    </span>
                  )}
                  <Original item={item} />
                  {!archived && (
                    <Button variant="ghost" size="sm" onClick={() => show(item)}>
                      移动
                    </Button>
                  )}
                </div>
              ))}
            </section>
          );
        })}
      </div>
      {panel === "chat" && (
        <NewChatDialog
          open
          onOpenChange={() => show(null)}
          bots={{ data: bots }}
          onCreate={createChat}
        />
      )}
      {panel && panel !== "chat" && (
        <Dialog open onOpenChange={() => show(null)}>
          <DialogContent aria-describedby={undefined}>
            <DialogTitle>
              {panel === "todo"
                ? "添加待办"
                : panel === "decision"
                  ? "记录决策"
                  : panel === "invite"
                    ? "邀请成员"
                    : panel === "add"
                      ? "添加已有内容"
                      : "移动到其他项目"}
            </DialogTitle>
            {note && (
              <form
                className="space-y-4"
                onSubmit={(e) => {
                  e.preventDefault();
                  if (!problem) void apply(note);
                }}
              >
                <Textarea
                  aria-label="内容"
                  placeholder={panel === "todo" ? "接下来要做什么？" : "定下了什么，为什么？"}
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                {draft && problem && <p className={hint}>{problem}</p>}
                <DialogFooter>
                  <Button type="submit" disabled={!!problem || save.pending}>
                    保存
                  </Button>
                </DialogFooter>
              </form>
            )}
            {panel === "add" && (
              <>
                <Input
                  aria-label="搜索团队内容"
                  placeholder="搜索对话、群聊、文档和成果"
                  value={draft}
                  onChange={(e) => setDraft(e.target.value)}
                />
                <p className={hint}>已归入项目的内容，可在原项目中移动。</p>
                <div className="max-h-72 overflow-y-auto">
                  {available.map((i) => (
                    <button
                      key={i.id}
                      className={row}
                      disabled={save.pending}
                      onClick={() => {
                        if (i.kind === "chat" || i.kind === "doc" || i.kind === "file")
                          void apply({ action: "add", kind: i.kind, id: i.id });
                      }}
                    >
                      <span className="shrink-0 text-muted-foreground">{itemLabel(i)}</span>
                      <span className="truncate">{i.title}</span>
                    </button>
                  ))}
                  {!available.length && <p className={hint}>没有可添加的内容</p>}
                </div>
              </>
            )}
            {panel === "invite" && (
              <div className="max-h-72 overflow-y-auto">
                {invitees.map((m) => (
                  <button
                    key={m.id}
                    className={row}
                    disabled={save.pending}
                    onClick={() => void apply({ action: "invite", userId: m.id })}
                  >
                    <MemberAvatar member={m} />
                    {m.name}
                    <span className="truncate text-muted-foreground">{m.email}</span>
                  </button>
                ))}
                {!invitees.length && <p className={hint}>团队成员都已加入</p>}
              </div>
            )}
            {typeof panel === "object" && (
              <>
                <p className={hint}>{panel.title}</p>
                <div className="max-h-72 overflow-y-auto">
                  {targets.map((p) => (
                    <button
                      key={p.id}
                      className={row}
                      disabled={save.pending}
                      onClick={() =>
                        void apply({ action: "move", id: panel.id, kind: panel.kind, to: p.id })
                      }
                    >
                      <Dot color={p.color} />
                      {p.name}
                    </button>
                  ))}
                  {panel.kind !== "todo" && panel.kind !== "decision" ? (
                    <button
                      className={row}
                      disabled={save.pending}
                      onClick={() =>
                        void apply({ action: "move", id: panel.id, kind: panel.kind, to: null })
                      }
                    >
                      移出项目，保留原件
                    </button>
                  ) : (
                    !targets.length && <p className={hint}>请先新建或恢复另一个项目</p>
                  )}
                </div>
              </>
            )}
            {error}
          </DialogContent>
        </Dialog>
      )}
    </Page>
  );
}
