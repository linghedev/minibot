/** 团队草稿箱。每份草稿按版本重建编辑器，发送前展示完整目标、附件和正文。 */
import { useState } from "react";
import { Link } from "react-router";
import {
  draftActionSchema,
  type DraftAction,
  type DraftInbox,
  type DraftPolicy,
  type OutboundDraft,
} from "@minibot/protocol/api";
import { Page, EmptyState } from "#components/layout/layout.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import { Switch } from "#components/ui/switch.tsx";
import { zh } from "#lib/text/spacing.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";
import { cn } from "#lib/utils.ts";

type Props = {
  inbox: DraftInbox;
  act: (id: string, body: DraftAction) => Promise<void>;
  configure: (id: string, policy: DraftPolicy) => Promise<void>;
};
const labels = { reply: "外部回复", notice: "主动通知", document: "文档更新" };
const time = (at: number) =>
  new Date(at).toLocaleString("zh-CN", {
    month: "numeric",
    day: "numeric",
    hour: "2-digit",
    minute: "2-digit",
  });
function status(d: OutboundDraft) {
  if (d.state === "discarded") return "已丢弃";
  if (d.state === "pending") return "待确认";
  if (d.state === "rewriting") return "正在重写";
  if (d.docId) return "已发布";
  if (d.receipts.some((r) => ["unknown", "failed", "cancelled"].includes(r.state)))
    return "请核对发送结果";
  return d.receipts.length && d.receipts.every((r) => r.state === "sent") ? "已送达" : "发送中";
}
function Settings({
  bot,
  configure,
}: {
  bot: DraftInbox["bots"][number];
  configure: Props["configure"];
}) {
  const save = useAction((kind: keyof DraftPolicy, value: boolean) =>
    configure(bot.id, { ...bot.policy, [kind]: value }),
  );
  return (
    <div className="space-y-4 border-b py-5">
      <div className="flex items-center gap-2 text-headline-sm">
        <BotAvatar id={bot.id} size={32} />
        {bot.name}
      </div>
      <div className="flex flex-wrap gap-x-8 gap-y-3">
        {(["reply", "notice", "document"] as const).map((kind) => (
          <label className="flex items-center gap-3" key={kind}>
            <Switch
              checked={bot.policy[kind]}
              disabled={save.pending}
              onCheckedChange={(value) => void save.run(kind, value)}
            />
            {labels[kind]}
          </label>
        ))}
      </div>
      {save.error ? (
        <p role="alert" className="text-destructive">
          {save.error}
        </p>
      ) : (
        save.done && (
          <p role="status" className="text-muted-foreground">
            已保存
          </p>
        )
      )}
    </div>
  );
}
function Review({ draft: d, act }: { draft: OutboundDraft; act: Props["act"] }) {
  const paths = usePaths();
  const [text, setText] = useState(d.text);
  const [note, setNote] = useState("");
  const [mode, setMode] = useState<"read" | "edit" | "return" | "discard">("read");
  const version = d.history.length;
  const submit = useAction(async (body: DraftAction) => {
    const error = schemaProblem(draftActionSchema, body);
    if (error) throw new Error(error);
    await act(d.id, body);
    setMode("read");
  });
  const pending = d.state === "pending";
  const last = d.history.at(-1)!;
  return (
    <article className="min-w-0 space-y-4 rounded-lg border bg-card p-4 md:p-5">
      <div className="flex items-start gap-3">
        <BotAvatar id={d.botId} size={36} mood={d.state === "rewriting" ? "working" : "idle"} />
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-x-2 text-title">
            {d.botName}
            <span className="text-label-md text-muted-foreground">
              {labels[d.kind]} · {time(d.history[0]!.at)}
            </span>
          </div>
          <div className="text-label-md text-muted-foreground">
            来自{" "}
            <Link
              className="hover:underline"
              to={d.chatName ? paths.chat(d.chatId) : paths.bot(d.botId)}
            >
              {d.chatName ?? zh`${d.botName}的对话`}
            </Link>
          </div>
        </div>
        <span className={cn("text-label-md", pending ? "text-brand" : "text-muted-foreground")}>
          {status(d)}
        </span>
      </div>
      <div className="space-y-2 rounded-md bg-muted p-4">
        <div className="text-title wrap-anywhere">
          {d.docId ? (
            <Link className="hover:underline" to={paths.doc(d.docId)}>
              {d.target}
            </Link>
          ) : (
            "发往 " + d.target
          )}
        </div>
        {mode === "edit" ? (
          <Textarea
            aria-label="正文"
            value={text}
            disabled={submit.pending}
            onChange={(e) => setText(e.target.value)}
          />
        ) : (
          <p className="max-h-80 overflow-auto text-body-md whitespace-pre-wrap wrap-anywhere">
            {d.text}
          </p>
        )}
        {d.files.length > 0 && <p className="text-muted-foreground">附件 · {d.files.join("、")}</p>}
      </div>
      {d.receipts.map(
        (r, i) =>
          r.reason && (
            <p key={d.id + String(i)} className="text-destructive">
              {r.reason}
            </p>
          ),
      )}
      {mode === "return" && (
        <Input
          autoFocus
          aria-label="修改意见"
          placeholder="希望 Bot 怎么改？"
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      )}
      {mode === "discard" && <p>丢弃后不能再发送这份草稿，处理记录会保留。</p>}
      {(pending || d.state === "rewriting") && (
        <fieldset
          disabled={submit.pending}
          className="flex flex-wrap items-center justify-end gap-2"
        >
          {mode === "read" ? (
            <>
              <Button variant="destructive" onClick={() => setMode("discard")}>
                丢弃
              </Button>
              <span className="flex-1" />
              {pending && (
                <>
                  <Button variant="ghost" onClick={() => setMode("return")}>
                    退回重写
                  </Button>
                  <Button variant="outline" onClick={() => setMode("edit")}>
                    编辑
                  </Button>
                </>
              )}
            </>
          ) : (
            <>
              <Button
                variant="ghost"
                onClick={() => {
                  setMode("read");
                  setText(d.text);
                  submit.reset();
                }}
              >
                取消
              </Button>
              {mode === "discard" && (
                <Button
                  variant="destructive-soft"
                  onClick={() => void submit.run({ action: "discard", version })}
                >
                  确认丢弃
                </Button>
              )}
              {mode === "return" && (
                <Button onClick={() => void submit.run({ action: "return", version, note })}>
                  提交意见
                </Button>
              )}
              {mode === "edit" && (
                <Button
                  variant="outline"
                  onClick={() => void submit.run({ action: "edit", version, text })}
                >
                  保存修改
                </Button>
              )}
            </>
          )}
          {pending && (mode === "read" || mode === "edit") && (
            <Button onClick={() => void submit.run({ action: "approve", version, text })}>
              {d.docId ? "通过并发布" : "通过并发送"}
            </Button>
          )}
        </fieldset>
      )}
      {submit.pending && <p role="status">正在提交</p>}
      {submit.error && (
        <p role="alert" className="text-destructive">
          {submit.error}
        </p>
      )}
      <details className="text-label-md text-muted-foreground">
        <summary className="cursor-pointer">
          处理记录 · {last.actor} {last.action} · {time(last.at)}
        </summary>
        <ol className="mt-3 space-y-3 border-l pl-4">
          {d.history.map((event, i) => (
            <li key={d.id + String(i + 1)}>
              {time(event.at)} · {event.actor} {event.action}
              {event.text && (
                <p className="mt-1 whitespace-pre-wrap text-foreground wrap-anywhere">
                  {event.text}
                </p>
              )}
            </li>
          ))}
        </ol>
      </details>
    </article>
  );
}
/** 规则只影响之后起草的内容，已通过与已丢弃的草稿都留在处理记录里。 */
export function DraftsView({ inbox, act, configure }: Props) {
  const [tab, setTab] = useState<"pending" | "done" | "rules">("pending");
  const waiting = inbox.items.filter((d) => d.state === "pending" || d.state === "rewriting");
  const items =
    tab === "pending"
      ? waiting
      : inbox.items.filter((d) => d.state === "approved" || d.state === "discarded");
  return (
    <Page
      narrow
      title="待确认"
      actions={
        <Button variant="outline" onClick={() => setTab(tab === "rules" ? "pending" : "rules")}>
          {tab === "rules" ? "返回草稿箱" : "确认规则"}
        </Button>
      }
    >
      {tab === "rules" ? (
        <section>
          <h2 className="text-headline-md">哪些内容需要先确认？</h2>
          <p className="mt-2 text-muted-foreground">
            关闭后，Bot 会直接发送或发布这类内容。已起草的内容仍需确认。
          </p>
          {inbox.bots.map((bot) => (
            <Settings key={bot.id} bot={bot} configure={configure} />
          ))}
        </section>
      ) : (
        <>
          <div className="flex gap-2">
            {(["pending", "done"] as const).map((t) => (
              <Button
                key={t}
                variant={t === tab ? "outline-muted" : "ghost"}
                aria-pressed={t === tab}
                onClick={() => setTab(t)}
              >
                {t === "pending" ? "待处理 " + waiting.length : "已处理"}
              </Button>
            ))}
          </div>
          {items.length ? (
            <div className="space-y-4">
              {items.map((d) => (
                <Review key={d.id + "-" + d.history.length} draft={d} act={act} />
              ))}
            </div>
          ) : (
            <EmptyState
              botId={inbox.bots[0]?.id ?? "drafts"}
              title={tab === "pending" ? "没有待确认的草稿" : "还没有处理记录"}
            >
              {tab === "pending"
                ? "Bot 起草的外部回复、主动通知和文档更新会出现在这里。"
                : "通过或丢弃的草稿会保留在这里。"}
            </EmptyState>
          )}
        </>
      )}
    </Page>
  );
}
