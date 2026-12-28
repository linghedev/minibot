/** 输入框旁的定时发送入口。日期用浏览器本地时区编辑，个人列表包含其他对话的待发消息。 */
import { useState } from "react";
import {
  scheduleTimeSchema,
  type ScheduledMessage,
  type SendMessageBody,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
} from "#components/ui/dialog.tsx";
import type { Draft } from "#lib/chats/draft.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

/** 由对话页面按登录成员提供列表和操作。 */
export type ScheduleControls = {
  open: boolean;
  setOpen: (open: boolean) => void;
  items: ScheduledMessage[] | undefined;
  error: string | undefined;
  retry: () => void;
  create: (body: SendMessageBody, sendAt: number) => Promise<void>;
  change: (id: string, sendAt?: number) => Promise<void>;
};

function localTime(at: number) {
  const date = new Date(at);
  return new Date(at - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

/** 没有可发送草稿时仍能管理已安排的消息。 */
export function ScheduledDialog({
  controls,
  draft,
  ready,
}: {
  controls: ScheduleControls;
  draft: Draft;
  ready: boolean;
}) {
  const [editing, setEditing] = useState<ScheduledMessage>();
  const [value, setValue] = useState("");
  const [notice, setNotice] = useState("");
  const action = useAction(async (cancelId?: string) => {
    setNotice("");
    if (cancelId) {
      await controls.change(cancelId);
      setNotice("已取消发送");
    } else {
      const sendAt = new Date(value).getTime();
      const problem = schemaProblem(scheduleTimeSchema, { sendAt });
      if (problem) throw new Error(problem);
      if (editing) {
        await controls.change(editing.id, sendAt);
        setNotice("已修改发送时间");
      } else {
        await draft.send((text, attachments, replyTo, _id, deviceTargets) =>
          controls.create({ text, attachments, replyTo, deviceTargets }, sendAt),
        );
        const error = draft.snapshot().error;
        if (error) throw new Error(error);
        setNotice("已安排发送");
      }
    }
    setEditing(undefined);
  });
  function edit(item?: ScheduledMessage) {
    action.reset();
    setNotice("");
    setEditing(item);
    setValue(localTime(item?.sendAt ?? Date.now() + 3600000));
  }
  return (
    <Dialog
      open={controls.open}
      onOpenChange={(open) => {
        if (action.pending) return;
        if (open) edit();
        controls.setOpen(open);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="composer" aria-label="定时发送" title="定时发送">
          <Icon name="clock" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>定时发送</DialogTitle>
          <DialogDescription>
            本地时间（{new Intl.DateTimeFormat().resolvedOptions().timeZone}）
          </DialogDescription>
        </DialogHeader>
        {(ready || editing) && (
          <div className="grid gap-3">
            <p className="line-clamp-3 whitespace-pre-wrap break-all text-body-sm">
              {editing ? editing.body.text || "附件" : draft.snapshot().value || "附件"}
            </p>
            <Input
              type="datetime-local"
              aria-label="发送时间"
              value={value}
              onChange={(e) => {
                setValue(e.target.value);
                action.reset();
              }}
              disabled={action.pending}
            />
            <div className="flex justify-end gap-2">
              {editing && (
                <Button variant="ghost" disabled={action.pending} onClick={() => edit()}>
                  返回
                </Button>
              )}
              <Button disabled={action.pending} onClick={() => void action.run()}>
                {action.pending ? "处理中…" : editing ? "保存时间" : "安排发送"}
              </Button>
            </div>
          </div>
        )}
        {action.error && (
          <p role="alert" className="text-body-sm text-destructive">
            {action.error}
          </p>
        )}
        {notice && (
          <p role="status" className="text-body-sm text-brand">
            {notice}
          </p>
        )}
        {!editing && (
          <section className="grid gap-2">
            <h3 className="text-label-lg">我的定时消息</h3>
            {controls.error ? (
              <div role="alert">
                {controls.error}
                <Button variant="ghost" onClick={controls.retry}>
                  重试
                </Button>
              </div>
            ) : !controls.items ? (
              <p>加载中…</p>
            ) : !controls.items.length ? (
              <p className="text-body-sm text-muted-foreground">暂无定时消息</p>
            ) : (
              controls.items.map((item) => (
                <article key={item.id} className="grid min-w-0 gap-2 border-t pt-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-1">
                    <strong className="break-all text-label-lg">{item.target}</strong>
                    <time className="text-label-md text-muted-foreground">
                      {new Date(item.sendAt).toLocaleString("zh-CN", {
                        dateStyle: "medium",
                        timeStyle: "short",
                      })}
                    </time>
                  </div>
                  <p className="max-h-32 overflow-auto whitespace-pre-wrap break-all text-body-sm">
                    {item.body.text}
                  </p>
                  {!!item.body.attachments?.length && (
                    <p className="text-label-md">{item.body.attachments.length} 个附件</p>
                  )}
                  {item.failure && (
                    <p className="text-body-sm text-destructive">发送失败 · {item.failure}</p>
                  )}
                  <div className="flex justify-end gap-1">
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={action.pending}
                      onClick={() => void action.run(item.id)}
                    >
                      {item.failure ? "移除" : "取消发送"}
                    </Button>
                    <Button
                      size="sm"
                      variant="outline"
                      disabled={action.pending}
                      onClick={() => edit(item)}
                    >
                      {item.failure ? "重新安排" : "修改时间"}
                    </Button>
                  </div>
                </article>
              ))
            )}
          </section>
        )}
      </DialogContent>
    </Dialog>
  );
}
