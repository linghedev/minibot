/** 输入框里的并排回答。候选和已选状态由页面提供，弹窗只管理发起前的选择与操作反馈。 */
import {
  comparisonBodySchema,
  type Bot,
  type Comparison,
  type ComparisonBody,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Markdown } from "#components/markdown.tsx";
import { Button } from "#components/ui/button.tsx";
import { Textarea } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";

/** 当前成员最近的一轮，未加载时为 undefined，没有记录时为 null。 */
export type ComparisonControls = {
  chatId: string;
  open: boolean;
  setOpen: (open: boolean) => void;
  round: Comparison | null | undefined;
  error: unknown;
  reload: () => void;
  change: (body: ComparisonBody) => Promise<Comparison>;
  save: (question: string, name: string, text: string) => Promise<string>;
};

function CopyAnswer({ text }: { text: string }) {
  const copy = useAction(() => navigator.clipboard.writeText(text));
  return (
    <>
      <Button size="sm" variant="ghost" disabled={copy.pending} onClick={() => void copy.run()}>
        {copy.done ? "已复制" : "复制"}
      </Button>
      {copy.error && (
        <span role="alert" className="text-destructive">
          {copy.error}
        </span>
      )}
    </>
  );
}

/** 单聊可以邀请团队其他 Bot，群聊只传入群内成员。关闭弹窗不终止任务。 */
export function ComparisonDialog({
  controls,
  bots,
  current,
  draft,
  onUsed,
}: {
  controls: ComparisonControls;
  bots: Bot[];
  current: string | undefined;
  draft: string;
  onUsed: (question: string) => void;
}) {
  const { round, open, setOpen } = controls;
  const paths = usePaths();
  const [question, setQuestion] = useState("");
  const [ids, setIds] = useState<string[]>([]);
  const [editing, setEditing] = useState(false);
  const [doc, setDoc] = useState("");
  const save = useAction(async (a: Comparison["answers"][number]) =>
    setDoc(await controls.save(round!.question, a.name, a.text)),
  );
  const action = useAction(async (body: ComparisonBody) => {
    const next = await controls.change(body);
    if (body.action === "start") {
      setEditing(false);
      setDoc("");
      save.reset();
    }
    if (body.action === "choose") onUsed(next.question);
  });
  const running = round?.answers.some((a) => a.status === "running");
  const request = { action: "start", question, botIds: ids } as const;
  const prepare = () => {
    setQuestion(draft);
    setIds([...new Set([...(current ? [current] : []), ...bots.map((b) => b.id)])].slice(0, 2));
    action.reset();
  };
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (value) {
          prepare();
          setEditing(false);
        }
        setOpen(value);
      }}
    >
      <DialogTrigger asChild>
        <Button size="sm" variant="ghost">
          并排回答
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-5xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>并排回答</DialogTitle>
          <DialogDescription>
            选择 2 至 3 个 Bot 独立回答文字问题。选用后，问题和这一份回答会加入当前对话。
          </DialogDescription>
        </DialogHeader>
        {controls.error ? (
          <div role="alert">
            {errorText(controls.error)}{" "}
            <Button variant="outline" onClick={() => controls.reload()}>
              重试
            </Button>
          </div>
        ) : round === undefined ? (
          <p>正在加载…</p>
        ) : !round || editing ? (
          <>
            <div className="flex max-h-44 flex-wrap gap-2 overflow-y-auto">
              {bots.map((bot) => {
                const selected = ids.includes(bot.id);
                return (
                  <Button
                    key={bot.id}
                    aria-label={bot.name}
                    variant={selected ? "default" : "outline"}
                    aria-pressed={selected}
                    disabled={action.pending || (!selected && ids.length >= 3)}
                    onClick={() =>
                      setIds(selected ? ids.filter((id) => id !== bot.id) : [...ids, bot.id])
                    }
                  >
                    <BotAvatar id={bot.id} size={20} />
                    {bot.name}
                  </Button>
                );
              })}
            </div>
            <Textarea
              aria-label="共同问题"
              placeholder="想让它们一起回答什么？"
              className="max-h-52"
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
            />
            <div className="flex items-center justify-end gap-2">
              {round && (
                <Button variant="ghost" onClick={() => setEditing(false)}>
                  返回上一轮
                </Button>
              )}
              <Button
                disabled={action.pending || !!schemaProblem(comparisonBodySchema, request)}
                onClick={() => void action.run(request)}
              >
                同时发送
              </Button>
            </div>
          </>
        ) : (
          <>
            <p className="max-h-28 overflow-auto whitespace-pre-wrap text-body-md font-medium wrap-anywhere">
              {round.question}
            </p>
            <div
              className={
                round.answers.length === 3
                  ? "grid gap-3 md:grid-cols-3"
                  : "grid gap-3 sm:grid-cols-2"
              }
            >
              {round.answers.map((a) => {
                const selected = a.botId === round.chosen;
                return (
                  <section
                    key={round.id + a.botId}
                    aria-label={a.name}
                    className={
                      "flex min-w-0 flex-col gap-3 rounded-xl border p-4 " +
                      (selected ? "border-brand" : "border-border")
                    }
                  >
                    <div className="flex items-center gap-2">
                      <BotAvatar
                        id={a.botId}
                        size={28}
                        mood={a.status === "running" ? "working" : "idle"}
                      />
                      <div className="min-w-0 flex-1">
                        <h3 className="truncate text-label-md font-medium">{a.name}</h3>
                        <p className="truncate text-label-sm text-muted-foreground">{a.model}</p>
                      </div>
                      <span role="status" className="text-label-sm">
                        {selected
                          ? "已选用"
                          : a.status === "running"
                            ? "进行中"
                            : a.status === "failed"
                              ? "失败"
                              : "已完成"}
                      </span>
                    </div>
                    {a.error && (
                      <p className="text-body-sm wrap-anywhere text-destructive">{a.error}</p>
                    )}
                    {a.text && (
                      <div className="max-h-[42dvh] overflow-auto wrap-anywhere">
                        <Markdown text={a.text} />
                      </div>
                    )}
                    <div className="mt-auto flex flex-wrap items-center gap-2">
                      {a.text && <CopyAnswer text={a.text} />}
                      {!round.chosen && a.status !== "running" && (
                        <Button
                          size="sm"
                          variant="outline"
                          disabled={action.pending}
                          onClick={() =>
                            void action.run({
                              action: a.status === "done" ? "choose" : "retry",
                              id: round.id,
                              botId: a.botId,
                            })
                          }
                        >
                          {a.status === "done" ? "选用" : "重试"}
                        </Button>
                      )}
                      {selected &&
                        (doc ? (
                          <Link className="text-label-md text-brand" to={paths.doc(doc)}>
                            打开文档
                          </Link>
                        ) : (
                          <Button
                            size="sm"
                            variant="outline"
                            disabled={save.pending}
                            onClick={() => void save.run(a)}
                          >
                            保存为文档
                          </Button>
                        ))}
                    </div>
                  </section>
                );
              })}
            </div>
            <div className="flex flex-wrap items-center justify-end gap-2">
              {!running && (
                <Button
                  variant="ghost"
                  disabled={action.pending || save.pending}
                  onClick={() => {
                    prepare();
                    setEditing(true);
                  }}
                >
                  新问题
                </Button>
              )}
              {round.chosen && <Button onClick={() => setOpen(false)}>继续对话</Button>}
            </div>
          </>
        )}
        {(action.error || save.error) && (
          <p role="alert" className="text-body-sm text-destructive">
            {action.error || save.error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
