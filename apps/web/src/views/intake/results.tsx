/** 团队查看明细、各选项票数和可分享的链接。关闭后仍可把结果交给 Bot。 */
import { useState } from "react";
import { Link } from "react-router";
import type { IntakeResults, Bot } from "@minibot/protocol/api";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";
import { usePaths } from "#lib/paths.ts";
import { Picker } from "./picker.tsx";
import { breakdown } from "./results.logic.ts";

const goals = [
  { name: "纪要", id: "一份纪要，列出主要结论和待确认事项" },
  { name: "待办", id: "一份待办清单，列出优先级、负责人和截止日期" },
  {
    name: "Minibot Doc",
    id: "一份 Minibot Doc。用 doc 工具创建在线文档并交付到资料库，包含摘要、统计和后续行动",
  },
];

/** 生成待确认的草稿，成员在团队对话中决定是否发送。 */
export function ResultsView({
  form,
  bots,
  close,
  prepare,
}: {
  form: IntakeResults;
  bots: readonly Bot[];
  close: () => Promise<void>;
  prepare: (bot: Bot, goal: string) => void;
}) {
  const paths = usePaths();
  const url = new URL(paths.fill(form.id), window.location.origin).href;
  const stop = useAction(close);
  const [confirm, setConfirm] = useState(false);
  const [botId, setBot] = useState("");
  const [goal, setGoal] = useState(goals[0]!.id);
  const bot = bots.find((b) => b.id === botId) ?? bots[0];
  const draft = useAction(() => {
    if (bot) prepare(bot, goal);
  });
  const total = form.entries.length;
  return (
    <Page
      narrow
      title={form.title}
      description={(form.closed ? "已关闭" : "收集中") + " · " + total + " 份回答"}
      actions={
        <Button asChild variant="outline">
          <Link to={paths.forms}>全部表单</Link>
        </Button>
      }
    >
      {!form.closed && (
        <section className="space-y-3 rounded-lg border p-4">
          <div className="flex items-center justify-between">
            <a className="text-title text-brand" href={url} target="_blank" rel="noreferrer">
              打开填写页
            </a>
            {!confirm && (
              <Button size="sm" variant="ghost" onClick={() => setConfirm(true)}>
                关闭表单
              </Button>
            )}
          </div>
          {confirm && (
            <div className="flex flex-wrap items-center gap-2 text-body-sm">
              关闭后无法恢复，已有回答会保留。
              <Button variant="outline" disabled={stop.pending} onClick={() => setConfirm(false)}>
                取消
              </Button>
              <Button
                variant="destructive-soft"
                disabled={stop.pending}
                onClick={() => void stop.run()}
              >
                确认关闭
              </Button>
            </div>
          )}
          <CopyField value={url} label="复制链接" />
          {stop.error && <FieldHint error>{stop.error}</FieldHint>}
        </section>
      )}
      {!total ? (
        <p className="text-body-sm text-muted-foreground">还没有收到回答。</p>
      ) : (
        <>
          <section className="space-y-3">
            <h2 className="text-headline-md">交给 Bot 整理</h2>
            {bot ? (
              <>
                <div className="grid items-center gap-2 sm:grid-cols-3">
                  <Picker label="选择 Bot" items={bots} value={bot.id} change={setBot} />
                  <Picker label="整理方式" items={goals} value={goal} change={setGoal} />
                  <Button onClick={() => void draft.run()}>生成对话草稿</Button>
                </div>
                <FieldHint>草稿包含全部回答，确认发送后团队成员可在对话里查看。</FieldHint>
                {draft.error && <FieldHint error>{draft.error}</FieldHint>}
              </>
            ) : (
              <FieldHint>请先在侧栏新建 Bot。</FieldHint>
            )}
          </section>
          {breakdown(form).map((q) => (
            <section className="space-y-2" key={q.number}>
              <h3 className="text-title wrap-anywhere">
                {q.number}. {q.label}
              </h3>
              {q.counts.map(({ option, count }) => (
                <div key={option} className="flex items-center gap-3 text-body-sm">
                  <span className="w-1/3 wrap-anywhere">{option}</span>
                  <div className="h-2 flex-1 overflow-hidden rounded-full bg-muted">
                    <div
                      className="h-full rounded-full bg-brand"
                      style={{ width: (100 * count) / total + "%" }}
                    />
                  </div>
                  <span className="tabular-nums">{count} 份</span>
                </div>
              ))}
            </section>
          ))}
          <section>
            <h2 className="mb-3 text-headline-md">回答明细</h2>
            <div className="divide-y border-y">
              {form.entries.map((e) => (
                <details key={e.id}>
                  <summary className="cursor-pointer py-4 text-body-sm wrap-anywhere">
                    {new Date(e.createdAt).toLocaleString("zh-CN")} ·{" "}
                    {e.answers[0]?.join("、").slice(0, 70)}
                  </summary>
                  <dl className="space-y-3 pb-4">
                    {form.questions.map((q, i) => (
                      <div className="wrap-anywhere" key={e.id + "-" + i}>
                        <dt className="text-label-md text-muted-foreground">{q.label}</dt>
                        <dd className="text-body-md whitespace-pre-wrap">
                          {e.answers[i]?.join("、")}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </details>
              ))}
            </div>
          </section>
        </>
      )}
    </Page>
  );
}
