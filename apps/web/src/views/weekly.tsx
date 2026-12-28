/** 草稿只在编辑器里保留，核对来源时另开标签页。正式周报与导出共用栏目和链接。 */
import {
  weeklySections,
  weeklySchema,
  weekSchema,
  type WeeklyDraft,
  type WeeklyReport,
  type WeeklySummary,
} from "@minibot/protocol/api";
import { randomId } from "#lib/id.ts";
import { useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { Input, Textarea } from "#components/ui/input.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { markdown, monday, range, reference, shiftDate } from "./weekly.logic.ts";

type Item = WeeklyDraft["items"][number];
type Save = (draft: WeeklyDraft) => Promise<void>;

function Source({ item }: { item: Item }) {
  const paths = usePaths();
  if (!item.source) return null;
  const ref = reference(item.source, paths);
  return (
    <a
      className="inline-flex items-center gap-1 text-label-md text-brand hover:underline"
      href={ref.href}
      target="_blank"
      rel="noreferrer"
    >
      <Icon name="link" className="size-3.5" />
      {ref.label}
    </a>
  );
}

function Editor({ draft, save, cancel }: { draft: WeeklyDraft; save: Save; cancel: () => void }) {
  const [rows, setRows] = useState(() => draft.items.map((item) => ({ key: randomId(), item })));
  const action = useAction(async () => {
    const body = { start: draft.start, items: rows.map((row) => row.item) };
    const error = schemaProblem(weeklySchema, body);
    if (error) throw new Error(error);
    await save(body);
  });
  return (
    <Page narrow title="周报草稿" description={range(draft.start)}>
      <div className="space-y-1 text-body-sm text-muted-foreground">
        <p>
          已查阅团队对话、交付文档和文件。团队没有独立的待办和决策记录，相关条目按对话和文档摘要中的关键词提取，请核对状态和期限。
        </p>
        {!draft.items.length && <p>这周没有识别到可汇总的内容，可以手动添加。</p>}
      </div>
      <fieldset disabled={action.pending} className="min-w-0 space-y-6">
        {weeklySections.map((section) => {
          const group = rows.filter((row) => row.item.section === section);
          return (
            <section key={section} className="space-y-3">
              <div className="flex items-center justify-between">
                <h2 className="text-title">
                  {section}{" "}
                  <span className="text-label-md text-muted-foreground">{group.length}</span>
                </h2>
                <Button
                  variant="ghost"
                  size="sm"
                  aria-label={"添加到" + section}
                  onClick={() => {
                    action.reset();
                    setRows([...rows, { key: randomId(), item: { section, text: "" } }]);
                  }}
                >
                  <Icon name="plus" className="size-4" />
                  添加
                </Button>
              </div>
              {group.map(({ item, key }) => (
                <div key={key} className="flex items-start gap-2">
                  <Textarea
                    className="min-h-10 flex-1"
                    aria-label={section + "条目"}
                    placeholder="填写内容"
                    value={item.text}
                    onChange={(e) => {
                      action.reset();
                      setRows(
                        rows.map((row) =>
                          row.key === key ? { key, item: { ...item, text: e.target.value } } : row,
                        ),
                      );
                    }}
                  />
                  <div className="flex min-h-10 items-center gap-1">
                    <Source item={item} />
                    <Button
                      size="icon-sm"
                      variant="ghost"
                      aria-label={"移除" + section + "条目"}
                      onClick={() => {
                        action.reset();
                        setRows(rows.filter((row) => row.key !== key));
                      }}
                    >
                      <Icon name="close" className="size-4" />
                    </Button>
                  </div>
                </div>
              ))}
            </section>
          );
        })}
      </fieldset>
      <div className="sticky bottom-0 flex flex-wrap items-center justify-end gap-3 border-t bg-background py-4">
        <span className="mr-auto text-body-sm text-muted-foreground">保存后全团队可见</span>
        {action.error && (
          <p role="alert" className="text-body-sm text-destructive">
            {action.error}
          </p>
        )}
        <Button
          variant="ghost"
          disabled={action.pending}
          onClick={() => {
            if (window.confirm("放弃这份未保存的周报草稿？")) cancel();
          }}
        >
          放弃草稿
        </Button>
        <Button disabled={action.pending} onClick={() => void action.run()}>
          {action.pending ? "保存中…" : "确认保存"}
        </Button>
      </div>
    </Page>
  );
}

function byline(report: WeeklySummary) {
  return (
    report.author +
    " · " +
    new Date(report.createdAt).toLocaleString("zh-CN", { dateStyle: "medium", timeStyle: "short" })
  );
}

/** 起始日可自选，固定覆盖连续七天。 */
export function WeeklyView({
  timezone,
  history,
  generate,
  save,
}: {
  timezone: string;
  history: WeeklySummary[];
  generate: (start: string) => Promise<WeeklyDraft>;
  save: Save;
}) {
  const paths = usePaths();
  const current = monday(timezone);
  const [start, setStart] = useState(current);
  const [draft, setDraft] = useState<WeeklyDraft>();
  const action = useAction(async () => setDraft(await generate(start)));
  const valid = !schemaProblem(weekSchema, { start });
  if (draft) return <Editor draft={draft} save={save} cancel={() => setDraft(undefined)} />;
  return (
    <Page narrow title="周报" description="从团队对话和资料库生成草稿，核对后再保存。">
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-title">报告周期</h2>
          <span className="text-body-sm text-muted-foreground">团队时区 · {timezone}</span>
        </div>
        <fieldset disabled={action.pending} className="flex min-w-0 flex-wrap items-center gap-2">
          <div className="w-42">
            <Input
              aria-label="开始日期"
              type="date"
              min="1000-01-01"
              max="9999-12-24"
              value={start}
              onChange={(e) => {
                action.reset();
                setStart(e.target.value);
              }}
            />
          </div>
          <span className="text-body-sm">至 {valid ? shiftDate(start, 6) : "请选择开始日期"}</span>
          <Button size="sm" variant="ghost" onClick={() => setStart(shiftDate(current, -7))}>
            上周
          </Button>
          <Button size="sm" variant="ghost" onClick={() => setStart(current)}>
            本周
          </Button>
          <div className="ml-auto">
            <Button disabled={!valid || action.pending} onClick={() => void action.run()}>
              {action.pending ? "正在汇总…" : "生成草稿"}
            </Button>
          </div>
        </fieldset>
        {action.error && (
          <p role="alert" className="text-body-sm text-destructive">
            {action.error}
          </p>
        )}
      </Card>
      <section className="space-y-3">
        <h2 className="text-title">历史周报</h2>
        {!history.length && (
          <p className="text-body-sm text-muted-foreground">还没有人保存过周报。</p>
        )}
        <div className="divide-y">
          {history.map((report) => (
            <Link
              key={report.id}
              to={paths.report(report.id)}
              className="flex flex-wrap items-center justify-between gap-2 py-4 text-body-md hover:text-brand"
            >
              <span>{range(report.start)}</span>
              <span className="text-body-sm text-muted-foreground">{byline(report)}</span>
            </Link>
          ))}
        </div>
      </section>
    </Page>
  );
}

/** 在本机生成文件，来源仍需登录团队才能访问。 */
export function ReportView({ report }: { report: WeeklyReport }) {
  const paths = usePaths();
  function download() {
    const link = document.createElement("a");
    link.download = "团队周报-" + report.start + ".md";
    link.href = URL.createObjectURL(
      new Blob([markdown(report, paths, window.location.origin)], {
        type: "text/markdown;charset=utf-8",
      }),
    );
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  }
  return (
    <Page
      narrow
      title="团队周报"
      description={byline(report)}
      actions={
        <div className="flex gap-2">
          <Button variant="ghost" asChild>
            <Link to={paths.weekly}>历史周报</Link>
          </Button>
          <Button variant="outline" onClick={download}>
            <Icon name="download" className="size-4" />
            导出 Markdown
          </Button>
        </div>
      }
    >
      <p className="text-title">{range(report.start)}</p>
      {weeklySections.map((section) => {
        const group = report.items.filter((item) => item.section === section);
        return (
          group.length > 0 && (
            <section key={section} className="space-y-3 border-t pt-4">
              <h2 className="text-title">{section}</h2>
              <ul className="list-disc space-y-2 pl-5 text-body-md">
                {group.map((item) => (
                  <li key={JSON.stringify(item)} className="wrap-anywhere">
                    <span className="whitespace-pre-wrap">{item.text}</span> <Source item={item} />
                  </li>
                ))}
              </ul>
            </section>
          )
        );
      })}
    </Page>
  );
}
