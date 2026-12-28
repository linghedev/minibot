/** 团队审批列表和表单。消息摘要只用来预填事项，保存后按服务端返回的来源跳转。 */
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import {
  createApprovalSchema,
  decideApprovalSchema,
  type CreateApproval,
  type DecideApproval,
  type TeamApproval,
  type Member,
} from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  me: string;
  members: Member[];
  items: TeamApproval[];
  onCreate: (body: CreateApproval) => Promise<unknown>;
  onDecide: (id: string, body: DecideApproval) => Promise<unknown>;
};
type Source = { id: string; text: string };
const statusLabels = { pending: "待审批", approved: "已同意", rejected: "已拒绝" };
const variants = { pending: "attention", approved: "success", rejected: "destructive" } as const;
const date = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });

function RequestDialog({
  members,
  onCreate,
  source,
  close,
}: Pick<Props, "members" | "onCreate"> & { source: Source | undefined; close: () => void }) {
  const paths = usePaths();
  const [title, setTitle] = useState(source?.text.split("\n")[0]?.slice(0, 120) ?? "");
  const [description, setDescription] = useState("");
  const [approverId, setApproverId] = useState("");
  const submit = useAction(async () => {
    const body = { title, description, approverId, messageId: source?.id };
    const problem = schemaProblem(createApprovalSchema, body);
    if (problem) throw new Error(problem);
    await onCreate(body);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !submit.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>发起审批</DialogTitle>
        </DialogHeader>
        {!members.length ? (
          <p className="text-body-sm">
            需要另一位成员审批。
            <Link className="text-brand" to={paths.setting("members")}>
              邀请成员
            </Link>
          </p>
        ) : (
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void submit.run();
            }}
          >
            {source && (
              <blockquote className="line-clamp-3 rounded-md bg-muted p-3 text-body-sm wrap-anywhere text-muted-foreground">
                关联消息 · {source.text}
              </blockquote>
            )}
            <div className="grid gap-1.5">
              <Label htmlFor="subject">事项</Label>
              <Input
                id="subject"
                placeholder="例如，发布 1.2 版本"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="description">说明（选填）</Label>
              <Textarea
                id="description"
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label htmlFor="reviewer">审批人</Label>
              <Select value={approverId} onValueChange={setApproverId}>
                <SelectTrigger id="reviewer">
                  <SelectValue placeholder="选择一位成员" />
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
            {submit.error && (
              <FieldHint error role="alert">
                {submit.error}
              </FieldHint>
            )}
            <DialogFooter>
              <Button variant="ghost" disabled={submit.pending} onClick={close}>
                取消
              </Button>
              <Button type="submit" disabled={submit.pending}>
                {submit.pending ? "提交中" : "提交审批"}
              </Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

function Decision({ id, onDecide }: { id: string; onDecide: Props["onDecide"] }) {
  const [opinion, setOpinion] = useState("");
  const action = useAction(async (status: DecideApproval["status"]) => {
    const body = { status, opinion };
    const problem = schemaProblem(decideApprovalSchema, body);
    if (problem) throw new Error(problem);
    await onDecide(id, body);
  });
  return (
    <div className="grid gap-2 border-t pt-3">
      <Label htmlFor={id}>审批意见（选填）</Label>
      <Textarea
        id={id}
        value={opinion}
        onChange={(e) => setOpinion(e.target.value)}
        disabled={action.pending}
      />
      {action.error && (
        <FieldHint error role="alert">
          {action.error}
        </FieldHint>
      )}
      <div className="flex items-center justify-end gap-2">
        {action.pending && <FieldHint>提交中</FieldHint>}
        <Button
          variant="outline"
          disabled={action.pending}
          onClick={() => void action.run("rejected")}
        >
          拒绝
        </Button>
        <Button disabled={action.pending} onClick={() => void action.run("approved")}>
          同意
        </Button>
      </div>
    </div>
  );
}

/** 从消息进入时自动打开表单，关闭后清除历史记录中的消息摘要。 */
export function ApprovalsView({ me, members, items, onCreate, onDecide }: Props) {
  const paths = usePaths();
  const navigate = useNavigate();
  const location = useLocation();
  const source: Source | undefined = location.state?.approvalSource;
  const [open, setOpen] = useState(false);
  const [filter, setFilter] = useState("全部");
  const names = new Map(members.map((m) => [m.id, m.name]));
  const name = (id?: string) => (id && names.get(id)) || "已移除的成员";
  const pending = items.filter((item) => item.approverId === me && item.status === "pending");
  const rows =
    filter === "待我审批"
      ? pending
      : filter === "我发起的"
        ? items.filter((item) => item.requesterId === me)
        : items;
  function close() {
    setOpen(false);
    if (source) void navigate(paths.approvals, { replace: true, state: null });
  }
  return (
    <Page narrow title="审批" actions={<Button onClick={() => setOpen(true)}>发起审批</Button>}>
      <div className="flex flex-wrap gap-1">
        {["全部", "待我审批", "我发起的"].map((label) => (
          <Button
            key={label}
            size="sm"
            aria-pressed={filter === label}
            variant={filter === label ? "outline-muted" : "ghost"}
            onClick={() => setFilter(label)}
          >
            {label}
            {label === "待我审批" && pending.length > 0 && " · " + pending.length}
          </Button>
        ))}
      </div>
      {!rows.length && (
        <div className="py-12 text-center text-body-sm text-muted-foreground">
          {filter === "待我审批"
            ? "没有待你审批的事项"
            : filter === "我发起的"
              ? "你还没有发起审批"
              : "还没有与你相关的审批"}
        </div>
      )}
      <div className="grid gap-4">
        {rows.map((item) => {
          const { source: origin, status } = item;
          return (
            <article
              key={item.id}
              className="grid min-w-0 gap-3 rounded-xl border bg-card p-4 wrap-anywhere md:p-5"
            >
              <header className="flex items-start justify-between gap-3">
                <h2 className="text-title">{item.title}</h2>
                <Badge variant={variants[status]}>{statusLabels[status]}</Badge>
              </header>
              <div className="flex flex-wrap gap-x-4 gap-y-1 text-label-md text-muted-foreground">
                <span>发起人 · {name(item.requesterId)}</span>
                <span>审批人 · {name(item.approverId)}</span>
                <span>{date.format(item.createdAt)}</span>
              </div>
              {item.description && (
                <p className="text-body-sm whitespace-pre-wrap">{item.description}</p>
              )}
              {origin && (
                <Link
                  className="w-fit text-label-md text-brand hover:underline"
                  to={
                    origin.botId
                      ? paths.botMessage(origin.botId, origin.messageId)
                      : paths.chatMessage(origin.chatId, origin.messageId)
                  }
                >
                  查看原消息
                </Link>
              )}
              {item.decidedAt && (
                <div className="grid gap-1 rounded-md bg-muted p-3">
                  <p className="text-label-md text-muted-foreground">
                    审批意见 · {date.format(item.decidedAt)}
                  </p>
                  <p className="text-body-sm whitespace-pre-wrap">{item.opinion || "未填写意见"}</p>
                </div>
              )}
              {status === "pending" && item.approverId === me && (
                <Decision id={item.id} onDecide={onDecide} />
              )}
            </article>
          );
        })}
      </div>
      {(open || source) && (
        <RequestDialog
          members={members.filter((m) => m.id !== me)}
          source={source}
          onCreate={async (body) => {
            await onCreate(body);
            setFilter("全部");
          }}
          close={close}
        />
      )}
    </Page>
  );
}
