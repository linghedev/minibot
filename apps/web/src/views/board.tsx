/** 团队任务分列、协作关系和发起表单。选中项只保存编号，重新取数后弹窗同步显示最新进度。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  startWorkflowSchema,
  type ApiBody,
  type BoardTask,
  type Bot,
  type Workflow,
} from "@minibot/protocol/api";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { FieldHint, Label, Textarea } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import { workspaceStatus } from "#lib/bots/workspace.ts";
import { fileUrl } from "#lib/files/files.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { useAction } from "#lib/use-action.ts";
import { templates, stages } from "./board.logic.ts";

const labels = {
  running: "进行中",
  waiting: "待人工确认",
  succeeded: "已完成",
  failed: "异常",
  cancelled: "已停止",
  partial: "部分完成",
  queued: "等待前序",
  blocked: "前序未完成",
  lost: "连接中断",
};
const dots = {
  running: "bg-brand",
  waiting: "bg-attention",
  succeeded: "bg-success",
  failed: "bg-destructive",
};
type Props = {
  tasks: BoardTask[];
  bots: Bot[];
  saved: Workflow[];
  start: (body: ApiBody<"POST /api/workflow-runs">) => Promise<string>;
};

function Launch({
  bots,
  saved,
  submit,
}: {
  bots: Bot[];
  saved: Workflow[];
  submit: Props["start"];
}) {
  const ready = bots.filter((b) => workspaceStatus(b) === "ready");
  const options = [...templates, ...saved];
  const [choice, choose] = useState("0");
  const selected = options[Number(choice)] ?? templates[0]!;
  const [goal, setGoal] = useState("");
  const [overrides, assign] = useState<Record<string, string>>({});
  const steps = selected.steps.map((step, i) => ({
    ...step,
    botId:
      overrides[step.id] ??
      (ready.some((b) => b.id === step.botId) ? step.botId : (ready[i % ready.length]?.id ?? "")),
  }));
  const action = useAction(async () => {
    const body = { goal, definition: { name: selected.name, steps } };
    const error = schemaProblem(startWorkflowSchema, body);
    if (error) throw new Error(error);
    await submit(body);
  });
  return (
    <DialogContent className="max-h-[90dvh] overflow-y-auto">
      <DialogHeader>
        <DialogTitle>发起多 Bot 流水线</DialogTitle>
        <DialogDescription>每次运行会新建群聊，所有步骤的回复都保留在群里。</DialogDescription>
      </DialogHeader>
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run();
        }}
      >
        <div className="grid gap-2">
          <Label htmlFor="workflow">协作模板</Label>
          <Select
            value={choice}
            onValueChange={(value) => {
              choose(value);
              assign({});
              action.reset();
            }}
          >
            <SelectTrigger id="workflow">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              {options.map((item, i) => (
                <SelectItem key={"id" in item ? String(item.id) : item.name} value={String(i)}>
                  {item.name}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
        </div>
        <div className="grid gap-2">
          <Label htmlFor="goal">一句话目标</Label>
          <Textarea
            autoFocus
            id="goal"
            placeholder="例如，调研小团队如何管理客户反馈"
            value={goal}
            onChange={(e) => setGoal(e.target.value)}
          />
        </div>
        <div className="grid gap-2">
          {steps.map((s) => (
            <div key={s.id} className="grid grid-cols-2 items-center gap-2">
              <div>
                <div className="text-title">{s.name}</div>
                <p className="text-label-sm text-muted-foreground">
                  {s.dependsOn.length
                    ? "等待 " +
                      s.dependsOn.map((id) => steps.find((t) => t.id === id)?.name).join("、")
                    : "立即开始"}
                </p>
              </div>
              <Select value={s.botId} onValueChange={(id) => assign({ ...overrides, [s.id]: id })}>
                <SelectTrigger aria-label={s.name}>
                  <SelectValue placeholder="暂无在线 Bot" />
                </SelectTrigger>
                <SelectContent>
                  {ready.map((b) => (
                    <SelectItem key={b.id} value={b.id}>
                      {b.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          ))}
        </div>
        {ready.length < 2 && (
          <FieldHint>
            {ready.length ? "仅有一位 Bot 在线，将由它分步执行。" : "请先为 Bot 接入在线工作环境。"}
          </FieldHint>
        )}
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <DialogFooter>
          <Button type="submit" disabled={!ready.length || action.pending}>
            {action.pending ? "正在发起" : "发起流水线"}
          </Button>
        </DialogFooter>
      </form>
    </DialogContent>
  );
}

function Details({ task, bots }: { task: BoardTask; bots: Bot[] }) {
  const paths = usePaths();
  const levels = stages(task.nodes);
  return (
    <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
      <DialogHeader>
        <DialogTitle>{task.title}</DialogTitle>
        <DialogDescription className="wrap-anywhere">{task.goal}</DialogDescription>
      </DialogHeader>
      <div>
        {levels.map((group, i) => (
          <div key={group[0]!.id}>
            {i > 0 && (
              <div
                aria-hidden
                className="relative flex h-9 flex-col items-center justify-center text-muted-foreground"
              >
                {levels[i - 1]?.length === 2 &&
                group.length === 1 &&
                group[0]!.dependsOn.length === 2 ? (
                  <span className="hidden h-4 w-1/2 rounded-b-md border-x border-b border-current sm:block" />
                ) : (
                  <span className="h-4 border-l border-current" />
                )}
                {group.length === 2 && levels[i - 1]?.length === 1 ? (
                  <span className="hidden h-4 w-1/2 rounded-t-md border-x border-t border-current sm:block" />
                ) : (
                  <span className="h-3 border-l border-current" />
                )}
                <span
                  className={
                    group.length === 2 && levels[i - 1]?.length === 1
                      ? "absolute bottom-1 size-2 rotate-45 border-r border-b border-current sm:hidden"
                      : "absolute bottom-1 size-2 rotate-45 border-r border-b border-current"
                  }
                />
              </div>
            )}
            <div className={group.length > 1 ? "grid gap-2 sm:grid-cols-2" : "grid gap-2"}>
              {group.map((node) => {
                const bot = bots.find((b) => b.id === node.botId);
                const href =
                  node.messageId &&
                  (task.direct
                    ? paths.botMessage(task.nodes[0]!.botId, node.messageId)
                    : paths.chatMessage(task.chatId, node.messageId));
                return (
                  <div
                    key={node.id}
                    className="min-w-0 space-y-2 rounded-xl border bg-card p-3 wrap-anywhere"
                  >
                    <div className="flex items-center gap-2">
                      <BotAvatar
                        id={node.botId}
                        size={28}
                        mood={node.status === "running" ? "working" : "idle"}
                      />
                      <div className="min-w-0 flex-1">
                        <div className="text-title">{bot?.name ?? "已删除的 Bot"}</div>
                        <div className="text-label-sm text-muted-foreground">{node.name}</div>
                      </div>
                      <span className="text-label-md">{labels[node.status]}</span>
                    </div>
                    {node.dependsOn.length > 0 && (
                      <p className="text-label-sm text-muted-foreground">
                        来自{" "}
                        {node.dependsOn
                          .map((id) => task.nodes.find((n) => n.id === id)?.name ?? "主任务")
                          .join("、")}
                      </p>
                    )}
                    {node.error && <p className="text-label-md text-destructive">{node.error}</p>}
                    <div className="flex flex-wrap gap-3 text-label-md text-brand">
                      {href && (
                        <Link to={href}>{node.status === "waiting" ? "去确认" : "查看回复"}</Link>
                      )}
                      {node.outputs.map((o) =>
                        o.kind === "doc" ? (
                          <Link key={o.docId} to={paths.doc(o.docId, o.seq)}>
                            {o.title}
                          </Link>
                        ) : (
                          <a key={o.deliverableId} href={fileUrl(o.file.id)}>
                            {o.file.name}
                          </a>
                        ),
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </DialogContent>
  );
}

/** 从卡片进入详情，发起后自动定位到新实例。 */
export function BoardView({ tasks, bots, start, saved }: Props) {
  const [open, setOpen] = useState<string>();
  const task = tasks.find((t) => t.id === open);
  return (
    <Page
      title="编排看板"
      actions={
        <Button onClick={() => setOpen("new")}>
          <Icon name="plus" />
          发起流水线
        </Button>
      }
    >
      <div className="grid items-start gap-3 sm:grid-cols-2 xl:grid-cols-4">
        {(["running", "waiting", "succeeded", "failed"] as const).map((state) => {
          const items = tasks.filter((t) => t.status === state);
          return (
            <section key={state} className="min-w-0 space-y-2 rounded-xl bg-muted p-2">
              <h2 className="flex items-center gap-2 px-2 py-2 text-title">
                <span className={"size-2 rounded-full " + dots[state]} />
                {labels[state]}
                <span className="text-label-md text-muted-foreground">{items.length}</span>
              </h2>
              {!items.length && (
                <p className="py-6 text-center text-label-md text-muted-foreground">暂无任务</p>
              )}
              {items.map((t) => {
                const done = t.nodes.filter((n) => n.status === "succeeded").length;
                const ids = [...new Set(t.nodes.map((n) => n.botId))];
                return (
                  <button
                    key={t.id}
                    onClick={() => setOpen(t.id)}
                    className="block w-full cursor-pointer space-y-3 rounded-lg border bg-card p-3 text-left hover:border-brand"
                  >
                    <div className="flex gap-2 text-label-sm text-muted-foreground">
                      <span className="flex-1 truncate">
                        {t.direct ? (bots.find((b) => b.id === ids[0])?.name ?? t.title) : t.title}
                      </span>
                      {formatTime(t.createdAt)}
                    </div>
                    <div className="line-clamp-3 text-title wrap-anywhere">{t.goal}</div>
                    <div className="flex gap-1">
                      {t.nodes.map((n) => (
                        <span
                          key={n.id}
                          title={n.name + " · " + labels[n.status]}
                          className={
                            "h-1 flex-1 rounded-full " +
                            (n.status === "queued" || n.status === "blocked"
                              ? "bg-muted"
                              : (dots[n.status as keyof typeof dots] ?? dots.failed))
                          }
                        />
                      ))}
                    </div>
                    <div className="flex items-center gap-1 text-label-sm text-muted-foreground">
                      {ids.slice(0, 4).map((id) => (
                        <BotAvatar key={id} id={id} size={24} />
                      ))}
                      <span className="ml-auto">
                        {done} / {t.nodes.length} 已完成
                      </span>
                    </div>
                  </button>
                );
              })}
            </section>
          );
        })}
      </div>
      <Dialog
        open={open === "new" || !!task}
        onOpenChange={(v) => {
          if (!v) setOpen(undefined);
        }}
      >
        {open === "new" ? (
          <Launch
            bots={bots}
            saved={saved}
            submit={async (body) => {
              const id = await start(body);
              setOpen(id);
              return id;
            }}
          />
        ) : (
          task && <Details task={task} bots={bots} />
        )}
      </Dialog>
    </Page>
  );
}
