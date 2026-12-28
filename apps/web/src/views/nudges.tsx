/** 个人催办页。消息菜单带入引用，提交时只交消息编号，原文链接由服务端查出。 */
import {
  createNudgeBodySchema,
  type CreateNudgeBody,
  type Member,
  type MessageReference,
  type Nudge,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogFooter,
  DialogHeader,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";
import { schemaProblem } from "#lib/form.ts";

type Props = {
  me: string;
  members: Member[];
  items: Nudge[];
  onCreate: (body: CreateNudgeBody) => Promise<void>;
  onFinish: (id: string, action: "handle" | "cancel") => Promise<void>;
};

function later(minutes: number) {
  const date = new Date(Date.now() + minutes * 60000);
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function Composer({
  members,
  source,
  onCreate,
  close,
}: {
  members: Member[];
  source: MessageReference | undefined;
  onCreate: Props["onCreate"];
  close: (sent: boolean) => void;
}) {
  const [recipientId, setRecipient] = useState(
    members.find((m) => m.id === source?.author.id && source.author.kind === "member")?.id ??
      (members.length === 1 ? members[0]!.id : ""),
  );
  const [note, setNote] = useState("");
  const [time, setTime] = useState(() => later(60));
  const action = useAction(async () => {
    const body = { recipientId, note, remindAt: new Date(time).getTime(), messageId: source?.id };
    const problem = schemaProblem(createNudgeBodySchema, body);
    if (problem) throw new Error(problem);
    await onCreate(body);
    close(true);
  });
  const paths = usePaths();
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close(false);
      }}
    >
      <DialogContent>
        <DialogHeader>
          <DialogTitle>发起催办</DialogTitle>
          <DialogDescription>
            对方现在就能看到催办。到时还没处理，miniBot 会在站内提醒。
          </DialogDescription>
        </DialogHeader>
        {source && (
          <blockquote className="line-clamp-3 border-l-2 pl-3 text-body-sm wrap-anywhere text-muted-foreground">
            {source.text || "原消息附件"}
          </blockquote>
        )}
        {!members.length ? (
          <p className="text-body-sm">
            还没有其他成员。
            <Link className="text-brand" to={paths.setting("members")}>
              邀请成员
            </Link>
          </p>
        ) : (
          <form
            className="grid min-w-0 gap-4"
            onSubmit={(e) => {
              e.preventDefault();
              void action.run();
            }}
          >
            <div className="grid gap-1.5">
              <Label htmlFor="recipient">负责人</Label>
              <Select value={recipientId} onValueChange={setRecipient}>
                <SelectTrigger id="recipient">
                  <SelectValue placeholder="选择成员" />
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
            <div className="grid gap-1.5">
              <Label htmlFor="note">催办说明</Label>
              <Textarea
                id="note"
                placeholder="例如，请确认周五的发布清单"
                value={note}
                onChange={(e) => setNote(e.target.value)}
              />
            </div>
            <div className="grid gap-1.5">
              <Label htmlFor="remind">提醒时间</Label>
              <Input
                id="remind"
                type="datetime-local"
                value={time}
                onChange={(e) => setTime(e.target.value)}
              />
              <div className="flex gap-1">
                {[10, 60, 1440].map((minutes, i) => (
                  <Button
                    key={minutes}
                    type="button"
                    size="sm"
                    variant="ghost"
                    onClick={() => setTime(later(minutes))}
                  >
                    {["10 分钟后", "1 小时后", "明天此时"][i]}
                  </Button>
                ))}
              </div>
            </div>
            {action.error && (
              <FieldHint error role="alert">
                {action.error}
              </FieldHint>
            )}
            <DialogFooter>
              <Button
                type="button"
                variant="outline"
                disabled={action.pending}
                onClick={() => close(false)}
              >
                取消
              </Button>
              <Button disabled={action.pending}>{action.pending ? "正在发起" : "发起催办"}</Button>
            </DialogFooter>
          </form>
        )}
      </DialogContent>
    </Dialog>
  );
}

const stamp = new Intl.DateTimeFormat("zh-CN", { dateStyle: "medium", timeStyle: "short" });
function Row({
  item,
  sent,
  name,
  now,
  onFinish,
}: {
  item: Nudge;
  sent: boolean;
  name: string;
  now: number;
  onFinish: Props["onFinish"];
}) {
  const paths = usePaths();
  const { source, handledAt, remindAt } = item;
  const overdue = now >= remindAt;
  const action = useAction(() => onFinish(item.id, sent ? "cancel" : "handle"));
  const [confirm, setConfirm] = useState(false);
  return (
    <li className="flex flex-wrap items-center justify-between gap-4 py-5">
      <div className="min-w-0 flex-1 basis-64 space-y-2">
        <div className="flex flex-wrap items-center gap-2 text-body-sm">
          <span className="font-medium wrap-anywhere">
            {sent ? "催办" : "来自"} {name}
          </span>
          <Badge variant={handledAt ? "success" : overdue ? "attention" : "default"}>
            {handledAt ? "已处理" : overdue ? "已过提醒时间，仍未处理" : "待处理"}
          </Badge>
        </div>
        <p className="text-body-md wrap-anywhere whitespace-pre-wrap">{item.note}</p>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-label-sm text-muted-foreground">
          <span>提醒时间 {stamp.format(remindAt)}</span>
          {handledAt && <span>处理时间 {stamp.format(handledAt)}</span>}
          {source && (
            <Link
              className="text-brand hover:underline"
              to={
                source.botId
                  ? paths.botMessage(source.botId, source.messageId)
                  : paths.chatMessage(source.chatId, source.messageId)
              }
            >
              查看原文
            </Link>
          )}
        </div>
        {action.error && (
          <FieldHint error role="alert">
            {action.error}
          </FieldHint>
        )}
      </div>
      {!handledAt && (
        <div className="flex gap-2">
          {sent && confirm && (
            <Button variant="ghost" size="sm" onClick={() => setConfirm(false)}>
              保留
            </Button>
          )}
          <Button
            variant={sent && confirm ? "destructive-soft" : "outline"}
            size="sm"
            disabled={action.pending}
            onClick={() => {
              if (sent && !confirm) setConfirm(true);
              else void action.run();
            }}
          >
            {action.pending
              ? "正在提交"
              : sent
                ? confirm
                  ? "确认取消"
                  : "取消催办"
                : "标记已处理"}
          </Button>
        </div>
      )}
    </li>
  );
}

/** 收件和发件标签写入地址，刷新后保留当前列表。 */
export function NudgesView({ me, members, items, onCreate, onFinish }: Props) {
  const location = useLocation();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const sent = params.get("tab") === "sent";
  const source = (location.state as { nudgeSource?: MessageReference } | null)?.nudgeSource;
  const [open, setOpen] = useState(false);
  const now = useNow(items.some((n) => !n.handledAt));
  const rows = items.filter((n) => (sent ? n.senderId : n.recipientId) === me);
  const names = new Map(members.map((m) => [m.id, m.name]));
  return (
    <Page
      narrow
      title="催办"
      actions={
        <Button onClick={() => setOpen(true)}>
          <Icon name="plus" />
          发起催办
        </Button>
      }
    >
      <div className="flex w-fit gap-1 rounded-full bg-muted p-1">
        {["催我的", "我发起的"].map((label, i) => (
          <button
            key={label}
            aria-pressed={sent === (i === 1)}
            className="h-8 cursor-pointer rounded-full px-4 text-label-md font-medium text-muted-foreground aria-pressed:bg-card aria-pressed:text-foreground aria-pressed:ring-1 aria-pressed:ring-border"
            onClick={() => setParams(i ? { tab: "sent" } : {})}
          >
            {label}
          </button>
        ))}
      </div>
      {rows.length ? (
        <ul className="divide-y border-y">
          {rows.map((item) => (
            <Row
              key={item.id}
              item={item}
              sent={sent}
              now={now}
              name={names.get(sent ? item.recipientId : item.senderId) ?? "已移除成员"}
              onFinish={onFinish}
            />
          ))}
        </ul>
      ) : (
        <div className="flex flex-col items-center gap-3 py-16 text-body-sm text-muted-foreground">
          <Icon name="bell" />
          {sent ? "还没有发起过催办" : "暂时没有人催你"}
        </div>
      )}
      {(open || source) && (
        <Composer
          members={members.filter((m) => m.id !== me)}
          source={source}
          onCreate={onCreate}
          close={(created) => {
            setOpen(false);
            if (source && !created) void navigate(-1);
            else if (created) setParams({ tab: "sent" }, { replace: true, state: null });
          }}
        />
      )}
    </Page>
  );
}
