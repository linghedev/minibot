/** 事件触发中心。直接选 Bot 时填写指令，选已有任务时沿用它的指令和对话。 */
import { useState, type ReactElement } from "react";
import { Link } from "react-router";
import {
  createHookSchema,
  updateHookSchema,
  type Bot,
  type Chat,
  type CreateHook,
  type HookEvent,
  type HookFilter,
  type HookResult,
  type Routine,
} from "@minibot/protocol/api";
import { Page, EmptyState, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { RunBadge } from "#components/status.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Label, Textarea, FieldHint } from "#components/ui/input.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { hookCurl } from "./triggers.logic.ts";

type Props = {
  bots: Bot[];
  chats: Chat[];
  routines: Routine[];
  active: string;
  select: (id: string) => void;
  history: HookEvent[] | ReactElement;
  save: (body: CreateHook | { id: string; filter: HookFilter }) => Promise<Routine>;
  replay: (id: string) => Promise<HookResult>;
};

function Editor({ props, edit, close }: { props: Props; edit: Routine | null; close: () => void }) {
  const { bots, routines, save, select } = props;
  const [target, setTarget] = useState(bots[0]?.id ?? "");
  const [name, setName] = useState("");
  const [instruction, setInstruction] = useState("");
  const [field, setField] = useState(edit?.filter?.field ?? "");
  const [value, setValue] = useState(edit?.filter?.value ?? "");
  const existing = routines.find((r) => r.id === target);
  const action = useAction(async () => {
    const filter = field || value ? { field, value } : null;
    const body = edit
      ? { id: edit.id, filter }
      : existing
        ? { routineId: target, filter }
        : { botId: target, name, instruction, filter };
    const problem = schemaProblem(edit ? updateHookSchema : createHookSchema, body);
    if (problem) throw new Error(problem);
    const row = await save(body);
    select(row.id);
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{edit ? "编辑过滤规则" : "新建触发器"}</DialogTitle>
          <DialogDescription>
            {edit ? edit.name : "选择 Bot 后，回复会发到它的对话。已有例行任务沿用原对话。"}
          </DialogDescription>
        </DialogHeader>
        {!edit && (
          <>
            <div className="space-y-1">
              <Label htmlFor="target">触发目标</Label>
              <Select value={target} onValueChange={setTarget}>
                <SelectTrigger id="target">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  {bots.map((bot) => (
                    <SelectItem key={bot.id} value={bot.id}>
                      Bot · {bot.name}
                    </SelectItem>
                  ))}
                  {routines
                    .filter((r) => !r.webhook)
                    .map((r) => (
                      <SelectItem key={r.id} value={r.id}>
                        例行任务 · {r.name}（{bots.find((b) => b.id === r.botId)?.name}）
                      </SelectItem>
                    ))}
                </SelectContent>
              </Select>
            </div>
            {existing ? (
              <p className="text-body-sm wrap-anywhere">{existing.instruction}</p>
            ) : (
              <>
                <div className="space-y-1">
                  <Label htmlFor="name">名称</Label>
                  <Input
                    id="name"
                    placeholder="新 Issue 通知"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="instruction">Bot 指令</Label>
                  <Textarea
                    id="instruction"
                    placeholder="概括问题，建议下一步排查方法。"
                    value={instruction}
                    onChange={(e) => setInstruction(e.target.value)}
                  />
                </div>
              </>
            )}
          </>
        )}
        <div className="space-y-2">
          <Label htmlFor="field">过滤规则（可选）</Label>
          <div className="flex items-center gap-2">
            <Input
              id="field"
              placeholder="action"
              value={field}
              onChange={(e) => setField(e.target.value)}
            />
            <span className="shrink-0 text-body-sm">等于</span>
            <Input
              aria-label="匹配值"
              placeholder="opened"
              value={value}
              onChange={(e) => setValue(e.target.value)}
            />
          </div>
          <FieldHint>嵌套字段用点分隔，如 issue.state。两项都留空时接收全部事件。</FieldHint>
        </div>
        {action.error && <FieldHint error>{action.error}</FieldHint>}
        <DialogFooter>
          <Button variant="ghost" disabled={action.pending} onClick={close}>
            取消
          </Button>
          <Button disabled={action.pending} onClick={() => void action.run()}>
            {action.pending ? "正在保存" : edit ? "保存" : "生成 URL"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function HistoryRow({
  event,
  replay,
  enabled,
}: {
  event: HookEvent;
  replay: Props["replay"];
  enabled: boolean;
}) {
  const action = useAction(() => replay(event.id));
  const { request, status } = event;
  return (
    <div className="space-y-2 border-t py-3">
      <div className="flex flex-wrap items-center gap-2 text-label-md">
        {status === "filtered" ? <Badge>已过滤</Badge> : <RunBadge status={status} />}
        <span>
          {event.replayOf ? "重放 · " : ""}
          {request.method}
        </span>
        <time className="text-muted-foreground">{new Date(event.createdAt).toLocaleString()}</time>
        <div className="ml-auto">
          <Button
            size="sm"
            variant="outline"
            disabled={!enabled || action.pending}
            onClick={() => void action.run()}
          >
            {action.pending ? "正在重放" : action.done ? "再次重放" : "重放"}
          </Button>
        </div>
      </div>
      {action.error && <FieldHint error>{action.error}</FieldHint>}
      <details>
        <summary className="cursor-pointer text-label-md text-muted-foreground">
          原始 Payload
        </summary>
        <pre className="mt-2 max-h-64 overflow-auto rounded-md bg-muted p-3 text-mono-md wrap-anywhere whitespace-pre-wrap">
          {request.query.length > 0
            ? "?" + new URLSearchParams(request.query).toString() + "\n"
            : ""}
          {request.body || "（无正文）"}
        </pre>
      </details>
      {event.reply && (
        <p className="max-h-60 overflow-auto text-body-sm wrap-anywhere whitespace-pre-wrap">
          <span className="text-muted-foreground">Bot 回复 · </span>
          {event.reply}
        </p>
      )}
    </div>
  );
}

/** 只展开一项，复制链接和示例始终取已保存的配置。 */
export function TriggersView(props: Props) {
  const { bots, chats, routines, active, select, history, replay } = props;
  const [edit, setEdit] = useState<Routine | null | undefined>(undefined);
  const paths = usePaths();
  const hooks = routines.filter((row) => row.webhook);
  return (
    <Page
      narrow
      title="事件触发"
      description="用 Webhook 把外部事件发给 Bot。持有 URL 的人都能触发任务。"
      actions={
        <Button disabled={!bots.length} onClick={() => setEdit(null)}>
          <Icon name="plus" />
          新建触发器
        </Button>
      }
    >
      {!hooks.length && (
        <EmptyState botId={bots[0]?.id ?? PLACEHOLDER_BOT_ID} title="还没有触发器">
          {bots.length ? "新建触发器，接收 Issue、发布通知或监控告警。" : "先新建一个 Bot。"}
        </EmptyState>
      )}
      {hooks.map((row) => {
        const bot = bots.find((b) => b.id === row.botId);
        const chat = chats.find((c) => c.id === row.chatId);
        const open = active === row.id;
        return (
          <Card key={row.id}>
            <CardHeader>
              <CardTitle className="wrap-anywhere">{row.name}</CardTitle>
              {!row.enabled && <Badge>已停用</Badge>}
              <div className="ml-auto">
                <Button size="sm" variant="ghost" onClick={() => setEdit(row)}>
                  编辑过滤规则
                </Button>
              </div>
            </CardHeader>
            <div className="flex flex-wrap items-center gap-2 text-body-sm text-muted-foreground">
              <Link
                className="text-brand hover:underline"
                to={chat?.kind === "group" ? paths.chat(row.chatId) : paths.bot(row.botId)}
              >
                {bot?.name} · {chat?.kind === "group" ? chat.name : "Bot 对话"}
              </Link>
              <span className="wrap-anywhere">
                {row.filter ? row.filter.field + " = " + row.filter.value : "全部事件"}
              </span>
            </div>
            <CopyField value={row.webhook!} label="复制 URL" />
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Button
                size="sm"
                variant="outline"
                aria-expanded={open}
                onClick={() => select(open ? "" : row.id)}
              >
                {open ? "收起" : "调用示例与触发历史"}
              </Button>
              <Button variant="ghost" size="sm" asChild>
                <Link to={paths.botRoutines(row.botId)}>管理例行任务</Link>
              </Button>
            </div>
            {open && (
              <>
                <p className="text-body-sm wrap-anywhere">{row.instruction}</p>
                <CopyField
                  multiline
                  wrap
                  label="复制 curl"
                  value={hookCurl(row.webhook!, row.filter)}
                />
                <h3 className="mt-2 text-title">触发历史</h3>
                <FieldHint>显示最近 50 次请求。重放会按当前规则重新处理。</FieldHint>
                {Array.isArray(history) ? (
                  history.length ? (
                    history.map((event) => (
                      <HistoryRow
                        key={event.id}
                        event={event}
                        enabled={row.enabled}
                        replay={replay}
                      />
                    ))
                  ) : (
                    <p className="py-4 text-center text-body-sm text-muted-foreground">
                      还没收到请求，可以复制上面的 curl 命令试一试。
                    </p>
                  )
                ) : (
                  history
                )}
              </>
            )}
          </Card>
        );
      })}
      {edit !== undefined && <Editor props={props} edit={edit} close={() => setEdit(undefined)} />}
    </Page>
  );
}
