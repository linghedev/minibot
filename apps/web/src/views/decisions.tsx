/** 原讨论和可编辑草稿一起展示。列表只维护本地筛选条件，推翻时保留旧记录。 */
import {
  decisionSchema,
  type Decision,
  type DecisionDraft,
  type DecisionInput,
} from "@minibot/protocol/api";
import { useEffect, useState } from "react";
import { Link, useLocation } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { Input, Textarea, Label } from "#components/ui/input.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { day, markdown } from "./decisions.logic.ts";

/** 核对表单不自动提交，取消时丢弃本地修改。 */
export function DecisionEditor({
  draft,
  onConfirm,
}: {
  draft: DecisionDraft;
  onConfirm: (body: DecisionInput) => Promise<void>;
}) {
  const action = useAction(async (form: FormData) => {
    const body = {
      messageId: draft.messageId,
      project: String(form.get("project")),
      maker: String(form.get("maker")),
      conclusion: String(form.get("conclusion")),
      reason: String(form.get("reason")),
      links: [...new Set(String(form.get("links")).split(/\s+/).filter(Boolean))],
    };
    const error = schemaProblem(decisionSchema, body);
    if (error) throw new Error(error);
    await onConfirm(body);
  });
  const paths = usePaths();
  return (
    <Page
      narrow
      title="提取决策"
      description="核对后再确认。确认后团队成员都能查看，Bot 可以引用。"
    >
      <details open className="rounded-md bg-muted p-4 text-body-sm">
        <summary className="cursor-pointer font-medium">
          原讨论 · 最近 {draft.discussion.length} 条
        </summary>
        <p className="mt-3 max-h-48 overflow-auto whitespace-pre-wrap text-muted-foreground wrap-anywhere">
          {draft.discussion.join("\n\n")}
        </p>
      </details>
      <form
        className="flex flex-col gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(new FormData(e.currentTarget));
        }}
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Label>
            项目
            <Input name="project" defaultValue={draft.project} />
          </Label>
          <Label>
            拍板人
            <Input name="maker" defaultValue={draft.maker} />
          </Label>
        </div>
        <Label>
          结论
          <Textarea name="conclusion" defaultValue={draft.conclusion} />
        </Label>
        <Label>
          理由
          <Textarea name="reason" defaultValue={draft.reason} />
        </Label>
        <Label>
          相关链接（每行一个，可选）
          <Textarea name="links" defaultValue={draft.links.join("\n")} />
        </Label>
        {action.error && (
          <p role="alert" className="text-destructive">
            {action.error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <Button variant="ghost" asChild>
            <Link to={paths.decisions}>取消</Link>
          </Button>
          <Button type="submit" disabled={action.pending}>
            {action.pending ? "正在保存…" : "确认并记录"}
          </Button>
        </div>
      </form>
    </Page>
  );
}

function Picker({
  label,
  value,
  set,
  items,
}: {
  label: string;
  value: string;
  set: (v: string) => void;
  items: [string, string][];
}) {
  return (
    <Select value={value} onValueChange={set}>
      <SelectTrigger aria-label={label}>
        <SelectValue placeholder={label} />
      </SelectTrigger>
      <SelectContent>
        {items.map(([id, name]) => (
          <SelectItem key={id} value={id}>
            {name}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

type Replace = (id: string, target: string) => Promise<void>;
function ReplaceForm({
  row,
  records,
  onReplace,
}: {
  row: Decision;
  records: Decision[];
  onReplace: Replace;
}) {
  const [open, setOpen] = useState(false);
  const [target, set] = useState("");
  const action = useAction(onReplace);
  const options = records.filter((d) => !d.replacedBy && d.id !== row.id);
  if (!open)
    return (
      <Button variant="ghost" size="sm" onClick={() => setOpen(true)}>
        标记为已推翻
      </Button>
    );
  return (
    <div className="flex w-full flex-col gap-2">
      {options.length ? (
        <Picker
          label="选择替代决策"
          value={target}
          set={set}
          items={options.map((d) => [d.id, d.project + " · " + d.conclusion])}
        />
      ) : (
        <p>请先从新讨论中提取并确认替代决策。</p>
      )}
      {action.error && (
        <p role="alert" className="text-destructive">
          {action.error}
        </p>
      )}
      <div className="flex justify-end gap-2">
        <Button variant="ghost" onClick={() => setOpen(false)}>
          取消
        </Button>
        <Button
          disabled={action.pending || !options.some((x) => x.id === target)}
          onClick={() => void action.run(row.id, target)}
        >
          {action.pending ? "正在保存…" : "确认推翻"}
        </Button>
      </div>
    </div>
  );
}

/** 导出当前可见记录。查看替代项会清除筛选，确保能定位到目标。 */
export function DecisionList({ records, onReplace }: { records: Decision[]; onReplace: Replace }) {
  const [q, search] = useState("");
  const [project, choose] = useState("");
  const [from, start] = useState("");
  const [to, end] = useState("");
  const [status, change] = useState("all");
  const { hash } = useLocation();
  const paths = usePaths();
  const reset = () => {
    search("");
    choose("");
    start("");
    end("");
    change("all");
  };
  useEffect(() => {
    if (hash) document.getElementById(hash.slice(1))?.scrollIntoView({ block: "center" });
  }, [hash]);
  const rows = records.filter(
    (d) =>
      (!project || d.project === project) &&
      day(d.createdAt) >= from &&
      (!to || day(d.createdAt) <= to) &&
      (status === "all" || Boolean(d.replacedBy) === (status === "old")) &&
      [d.project, d.conclusion, d.reason, d.maker, d.confirmedBy, ...d.links]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  const download = () => {
    const a = document.createElement("a");
    a.href = URL.createObjectURL(
      new Blob([markdown(rows, records, window.location.origin)], {
        type: "text/markdown;charset=utf-8",
      }),
    );
    a.download = "团队决策记录.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Page
      narrow
      title="决策记录"
      actions={
        <Button variant="outline" disabled={!rows.length} onClick={download}>
          导出 Markdown
        </Button>
      }
    >
      {!records.length ? (
        <Card>
          <h2 className="font-medium">还没有决策记录</h2>
          <p className="text-body-sm text-muted-foreground">
            在对话中找到结论，打开那条消息的「更多消息操作」，选择「提取决策」。
          </p>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="col-span-2">
              <Input
                type="search"
                aria-label="搜索决策"
                placeholder="搜索结论、理由或拍板人"
                value={q}
                onChange={(e) => search(e.target.value)}
              />
            </div>
            <Picker
              label="项目"
              value={project ? "p" + project : "all"}
              set={(v) => choose(v === "all" ? "" : v.slice(1))}
              items={[
                ["all", "全部项目"],
                ...[...new Set(records.map((d) => d.project))].map((p): [string, string] => [
                  "p" + p,
                  p,
                ]),
              ]}
            />
            <Picker
              label="状态"
              value={status}
              set={change}
              items={[
                ["all", "全部状态"],
                ["active", "有效"],
                ["old", "已推翻"],
              ]}
            />
            <Label>
              确认日期从
              <Input type="date" value={from} onChange={(e) => start(e.target.value)} />
            </Label>
            <Label>
              到<Input type="date" value={to} onChange={(e) => end(e.target.value)} />
            </Label>
            <div className="col-span-2 flex items-end justify-end gap-3 text-body-sm text-muted-foreground">
              <Button variant="ghost" onClick={reset}>
                清除筛选
              </Button>
              <span className="py-2">{rows.length} 条决策</span>
            </div>
          </div>
          {!rows.length && <p>没有符合条件的决策。</p>}
          {rows.map((d) => (
            <Card key={d.id} id={d.id} className="wrap-anywhere target:border-brand">
              <div className="flex flex-wrap items-center gap-2 text-label-md text-muted-foreground">
                <span className={d.replacedBy ? "text-muted-foreground" : "text-brand"}>
                  {d.replacedBy ? "已推翻" : "有效"}
                </span>{" "}
                · {d.project} · {day(d.createdAt)}
              </div>
              <h2 className="text-body-lg font-medium">{d.conclusion}</h2>
              <p className="text-body-sm whitespace-pre-wrap">{d.reason}</p>
              {d.links.map((link) => (
                <a
                  className="text-body-sm text-brand hover:underline"
                  key={link}
                  href={link}
                  target="_blank"
                  rel="noreferrer"
                >
                  {link}
                </a>
              ))}
              {d.replacedBy && (
                <Link
                  className="rounded-md bg-muted p-3 text-body-sm hover:underline"
                  onClick={reset}
                  to={paths.decisions + "#" + d.replacedBy}
                >
                  {d.replacedAt && day(d.replacedAt)} 已由「
                  {records.find((r) => r.id === d.replacedBy)?.conclusion}」替代 →
                </Link>
              )}
              <div className="flex flex-wrap items-center gap-3 border-t pt-3 text-label-md text-muted-foreground">
                <span>
                  {d.maker} 拍板 · {d.confirmedBy} 确认
                </span>
                {d.source ? (
                  <Link className="text-brand hover:underline" to={d.source}>
                    原讨论
                  </Link>
                ) : (
                  "原讨论已删除"
                )}
                <div className="ml-auto" />
                {!d.replacedBy && <ReplaceForm row={d} records={records} onReplace={onReplace} />}
              </div>
            </Card>
          ))}
        </>
      )}
    </Page>
  );
}
