/** 群聊顶栏的投票窗口。草稿只在本地保留，提交后用服务器返回的个人选择和计票。 */
import {
  createPollSchema,
  type CreatePoll,
  type Poll,
  type PollAction,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogTrigger,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { FieldHint, Input, Label } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { useNow } from "#lib/use-now.ts";

/** 打开窗口才读取列表。操作完成后由调用方刷新。 */
export type PollPanel = {
  open: boolean;
  setOpen: (open: boolean) => void;
  data: Poll[] | undefined;
  error: string | undefined;
  retry: () => void;
  save: (body: CreatePoll | PollAction) => Promise<Poll>;
};
type Save = PollPanel["save"];

function NewPoll({ save, back }: { save: Save; back: () => void }) {
  const [question, setQuestion] = useState("");
  const [options, setOptions] = useState([
    { id: 1, value: "" },
    { id: 2, value: "" },
  ]);
  const [multiple, setMultiple] = useState(false);
  const [anonymous, setAnonymous] = useState(false);
  const [date, setDate] = useState("");
  const submit = useAction(async () => {
    const body = {
      question,
      options: options.map((o) => o.value),
      anonymous,
      multiple,
      deadline: date ? new Date(date).getTime() : null,
    };
    const problem = schemaProblem(createPollSchema, body);
    if (problem) throw new Error(problem);
    await save(body);
    back();
  });
  return (
    <form
      className="grid gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        void submit.run();
      }}
    >
      <Label className="grid gap-2">
        问题
        <Input
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder="下次发布安排在哪天？"
        />
      </Label>
      <fieldset className="grid gap-2">
        <legend className="mb-2 text-label-lg">选项</legend>
        {options.map((o, i) => (
          <div key={o.id} className="flex items-center gap-1">
            <Input
              aria-label={`选项 ${i + 1}`}
              placeholder={`选项 ${i + 1}`}
              value={o.value}
              onChange={(e) =>
                setOptions(
                  options.map((item) => (item === o ? { ...item, value: e.target.value } : item)),
                )
              }
            />
            {options.length > 2 && (
              <Button
                variant="ghost"
                size="sm"
                aria-label={`删除选项 ${i + 1}`}
                onClick={() => setOptions(options.filter((item) => item !== o))}
              >
                删除
              </Button>
            )}
          </div>
        ))}
        {options.length < 20 && (
          <Button
            variant="outline"
            size="sm"
            className="justify-self-start"
            onClick={() => setOptions([...options, { id: options.at(-1)!.id + 1, value: "" }])}
          >
            添加选项
          </Button>
        )}
      </fieldset>
      <Label className="flex justify-between">
        允许多选
        <Switch checked={multiple} onCheckedChange={setMultiple} />
      </Label>
      <Label className="flex justify-between">
        匿名投票
        <Switch checked={anonymous} onCheckedChange={setAnonymous} />
      </Label>
      <Label className="grid gap-2">
        截止时间（选填）
        <Input type="datetime-local" value={date} onChange={(e) => setDate(e.target.value)} />
      </Label>
      {submit.error && (
        <FieldHint role="alert" error>
          {submit.error}
        </FieldHint>
      )}
      <DialogFooter>
        <Button variant="ghost" disabled={submit.pending} onClick={back}>
          取消
        </Button>
        <Button type="submit" disabled={submit.pending}>
          {submit.pending ? "正在发起" : "发起投票"}
        </Button>
      </DialogFooter>
    </form>
  );
}

function Ballot({ poll, closed, save }: { poll: Poll; closed: boolean; save: Save }) {
  const [draft, setDraft] = useState<number[]>();
  const [confirm, setConfirm] = useState(false);
  const selected = closed ? poll.choices : (draft ?? poll.choices);
  const action = useAction(async (body: PollAction) => {
    await save(body);
    setDraft(undefined);
    setConfirm(false);
  });
  const { id } = poll;
  const changed =
    selected.length !== poll.choices.length || selected.some((i) => !poll.choices.includes(i));
  return (
    <article className="grid min-w-0 gap-3 py-4">
      <div>
        <h3 className="text-title wrap-anywhere">{poll.question}</h3>
        <p className="mt-1 text-body-sm text-muted-foreground wrap-anywhere">
          {poll.creator} 发起 · {poll.anonymous ? "匿名" : "公开"}
          {poll.multiple ? "多选" : "单选"} · {poll.participants} 人参与
        </p>
        {poll.deadline !== null && !poll.closed && (
          <FieldHint>{new Date(poll.deadline).toLocaleString()} 截止</FieldHint>
        )}
      </div>
      <fieldset
        disabled={closed || action.pending}
        aria-label={poll.question}
        className="grid min-w-0 gap-3"
      >
        {poll.options.map((o, i) => (
          <label key={o.label} className="grid min-w-0 gap-1.5 text-body-sm">
            <span className="flex items-center gap-2">
              <input
                className="size-4 shrink-0 accent-primary"
                name={id}
                type={poll.multiple ? "checkbox" : "radio"}
                checked={selected.includes(i)}
                onChange={(e) => {
                  setDraft(
                    !poll.multiple
                      ? [i]
                      : e.target.checked
                        ? [...selected, i]
                        : selected.filter((n) => n !== i),
                  );
                  action.reset();
                }}
              />
              <span className="flex-1 wrap-anywhere">{o.label}</span>
              <span className="shrink-0 tabular-nums">
                {o.count} 票 · {o.percent}%
              </span>
            </span>
            <span className="ml-6 h-1 overflow-hidden rounded-full bg-muted">
              <span
                className="block h-full rounded-full bg-primary"
                style={{ width: o.percent + "%" }}
              />
            </span>
            {!!o.voters?.length && (
              <span className="ml-6 text-label-sm text-muted-foreground wrap-anywhere">
                {o.voters.join("、")}
              </span>
            )}
          </label>
        ))}
      </fieldset>
      <div className="flex flex-wrap items-center justify-end gap-2">
        {closed ? (
          poll.published ? (
            <FieldHint>结果已发到群聊</FieldHint>
          ) : (
            poll.mine && (
              <Button
                size="sm"
                variant="outline"
                disabled={action.pending}
                onClick={() => void action.run({ kind: "publish", id })}
              >
                将结果发到群聊
              </Button>
            )
          )
        ) : confirm ? (
          <>
            <FieldHint>结束后不能再改票</FieldHint>
            <Button
              size="sm"
              variant="ghost"
              disabled={action.pending}
              onClick={() => setConfirm(false)}
            >
              取消
            </Button>
            <Button
              size="sm"
              disabled={action.pending}
              onClick={() => void action.run({ kind: "close", id })}
            >
              确认结束
            </Button>
          </>
        ) : (
          <>
            {poll.mine && (
              <Button
                size="sm"
                variant="ghost"
                disabled={action.pending}
                onClick={() => setConfirm(true)}
              >
                结束投票
              </Button>
            )}
            <Button
              size="sm"
              disabled={action.pending || !changed || !selected.length}
              onClick={() => void action.run({ kind: "vote", id, choices: selected })}
            >
              {poll.choices.length ? (changed ? "修改投票" : "已投票") : "提交投票"}
            </Button>
          </>
        )}
      </div>
      {action.pending && <FieldHint role="status">正在保存</FieldHint>}
      {action.error && (
        <FieldHint role="alert" error>
          {action.error}
        </FieldHint>
      )}
    </article>
  );
}

function PollList({ panel }: { panel: PollPanel }) {
  const now = useNow(true);
  const { data, error, retry, save } = panel;
  const ended = (p: Poll) => p.closed || (p.deadline !== null && p.deadline <= now);
  return (
    <div className="min-w-0">
      {error && (
        <div role="alert">
          {error}{" "}
          <Button variant="outline" onClick={retry}>
            重试
          </Button>
        </div>
      )}
      {!data && !error && <FieldHint>正在读取投票</FieldHint>}
      {data?.length === 0 && (
        <p className="py-8 text-center text-body-sm text-muted-foreground">这个群聊还没有投票</p>
      )}
      {data &&
        [false, true].map((closed) => {
          const group = data.filter((p) => ended(p) === closed);
          return (
            group.length > 0 && (
              <section key={String(closed)}>
                <h2 className="text-label-md text-muted-foreground">
                  {closed ? "已结束" : "进行中"} · {group.length}
                </h2>
                <div className="divide-y">
                  {group.map((p) => (
                    <Ballot key={p.id} poll={p} closed={closed} save={save} />
                  ))}
                </div>
              </section>
            )
          );
        })}
    </div>
  );
}

/** 入口始终可用，不依赖群里有 Bot 或工作环境在线。 */
export function PollDialog({ panel }: { panel: PollPanel }) {
  const [creating, setCreating] = useState(false);
  return (
    <Dialog
      open={panel.open}
      onOpenChange={(open) => {
        panel.setOpen(open);
        setCreating(false);
      }}
    >
      <DialogTrigger asChild>
        <Button variant="outline">投票</Button>
      </DialogTrigger>
      <DialogContent aria-describedby={undefined} className="max-h-[85dvh] overflow-y-auto">
        <div className="flex items-center justify-between pr-9">
          <DialogTitle>{creating ? "发起投票" : "群聊投票"}</DialogTitle>
          {!creating && (
            <Button size="sm" onClick={() => setCreating(true)}>
              发起投票
            </Button>
          )}
        </div>
        {creating ? (
          <NewPoll save={panel.save} back={() => setCreating(false)} />
        ) : (
          <PollList panel={panel} />
        )}
      </DialogContent>
    </Dialog>
  );
}
