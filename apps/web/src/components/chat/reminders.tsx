/** 消息菜单和侧栏共用的个人提醒弹窗。输入按本地时间解释，保存时转为时间戳。 */
import { createContext, useState } from "react";
import { reminderBodySchema, type ReminderList } from "@minibot/protocol/api";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { Input, Label } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";

type Item = ReminderList["items"][number];
type Target = Pick<Item, "messageId" | "preview">;

/** 无参数时打开个人列表，传消息时直接设置时间。 */
export const ReminderContext = createContext<((target?: Target) => void) | null>(null);

function localTime(ms: number) {
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
}

function Editor({
  target,
  dueAt,
  save,
  back,
}: {
  target: Target;
  dueAt: number | undefined;
  save: (time: number) => Promise<void>;
  back: () => void;
}) {
  const [time, setTime] = useState(() =>
    localTime(dueAt && dueAt > Date.now() ? dueAt : Date.now() + 3600000),
  );
  const action = useAction(async () => {
    const value = new Date(time).getTime();
    const problem = schemaProblem(reminderBodySchema, { dueAt: value });
    if (problem) throw new Error(problem);
    await save(value);
  });
  const choose = (value: string) => {
    action.reset();
    setTime(value);
  };
  return (
    <>
      <DialogHeader>
        <DialogTitle>{dueAt ? "修改提醒时间" : "稍后提醒"}</DialogTitle>
        <DialogDescription>仅你可见，到时在站内提醒你。</DialogDescription>
      </DialogHeader>
      <p className="line-clamp-3 rounded-md bg-muted p-3 text-body-sm break-words">
        {target.preview}
      </p>
      <div className="flex flex-wrap gap-2">
        {[15, 60, 180].map((minutes) => (
          <Button
            key={minutes}
            size="sm"
            variant="outline"
            onClick={() => choose(localTime(Date.now() + minutes * 60000))}
          >
            {minutes === 15 ? "15 分钟后" : minutes / 60 + " 小时后"}
          </Button>
        ))}
      </div>
      <div className="grid gap-2">
        <Label htmlFor="remind-time">提醒时间</Label>
        <Input
          id="remind-time"
          type="datetime-local"
          value={time}
          onChange={(e) => choose(e.target.value)}
        />
      </div>
      {action.error && (
        <p role="alert" className="text-body-sm text-destructive">
          {action.error}
        </p>
      )}
      <DialogFooter>
        <Button variant="ghost" disabled={action.pending} onClick={back}>
          取消
        </Button>
        <Button disabled={action.pending} onClick={() => void action.run()}>
          {action.pending ? "保存中…" : dueAt ? "保存修改" : "设置提醒"}
        </Button>
      </DialogFooter>
    </>
  );
}

/** 到期提醒一直显示到本人确认。未到期时查看原文不会取消提醒。 */
export function ReminderDialog({
  initial,
  data,
  error,
  retry,
  change,
  jump,
  close,
}: {
  initial: Target | null;
  data: ReminderList | undefined;
  error: string | undefined;
  retry: () => void;
  change: (id: string, time?: number) => Promise<void>;
  jump: (item: Item) => void;
  close: () => void;
}) {
  const [target, setTarget] = useState(initial);
  const remove = useAction(async (item: Item, open: boolean) => {
    await change(item.messageId);
    if (open) jump(item);
  });
  const back = () => {
    if (initial) close();
    else setTarget(null);
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        {target ? (
          <Editor
            target={target}
            dueAt={data?.items.find((item) => item.messageId === target.messageId)?.dueAt}
            back={back}
            save={async (time) => {
              await change(target.messageId, time);
              setTarget(null);
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>我的提醒</DialogTitle>
              <DialogDescription>仅你可见</DialogDescription>
            </DialogHeader>
            {error ? (
              <div role="alert">
                {error}{" "}
                <Button size="sm" variant="outline" onClick={retry}>
                  重试
                </Button>
              </div>
            ) : !data ? (
              <p>加载中…</p>
            ) : !data.items.length ? (
              <p className="py-6 text-center text-body-sm text-muted-foreground">暂无提醒</p>
            ) : (
              <div className="max-h-[60vh] divide-y overflow-y-auto">
                {data.items.map((item) => {
                  const due = item.dueAt <= data.now;
                  return (
                    <div key={item.messageId} className="grid gap-2 py-3">
                      <p
                        className={
                          due
                            ? "text-label-md text-attention"
                            : "text-label-md text-muted-foreground"
                        }
                      >
                        {due ? "已到期 · " : ""}
                        {new Date(item.dueAt).toLocaleString("zh-CN", {
                          dateStyle: "medium",
                          timeStyle: "short",
                        })}
                      </p>
                      <p className="line-clamp-2 text-body-sm break-words">{item.preview}</p>
                      <div className="flex flex-wrap gap-1">
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={remove.pending}
                          onClick={() => (due ? void remove.run(item, true) : jump(item))}
                        >
                          查看原消息
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={remove.pending}
                          onClick={() => setTarget(item)}
                        >
                          {due ? "再次提醒" : "修改时间"}
                        </Button>
                        <Button
                          size="sm"
                          variant="ghost"
                          disabled={remove.pending}
                          onClick={() => void remove.run(item, false)}
                        >
                          {due ? "知道了" : "取消提醒"}
                        </Button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
            {remove.error && (
              <p role="alert" className="text-body-sm text-destructive">
                {remove.error}
              </p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
