/**
 * 回复上方的工作时间。点击耗时展开整次任务的步骤，再点某一步查看命令和输出。
 * 有步骤在执行时默认展开，全部结束后默认收起。成员手动选择后沿用对话里保存的展开状态。
 */
import { useState } from "react";
import { Link } from "react-router";
import { messageSearch } from "#lib/paths.ts";
import { toolVisibility } from "@minibot/protocol";
import type { Run } from "@minibot/protocol/api";
import { useExpanded } from "./session.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { WorkingDots } from "#components/status.tsx";
import { highlightShell, type ShellTokenKind } from "#lib/text/shell-highlight.ts";
import { stepText, type ToolPart, workDuration } from "#lib/chats/work-log.ts";
import { useNow } from "#lib/use-now.ts";
import { cn } from "#lib/utils.ts";

const TOOL_ICONS: Partial<Record<string, IconName>> = {
  bash: "terminal",
  read: "file",
  write: "edit",
  edit: "edit",
  tool_search: "plug",
  memory_search: "memory",
  read_result: "file",
  web_search: "link",
  fetch_content: "link",
  get_search_content: "link",
  source_check: "link",
  deliver: "file",
  routine: "clock",
  skill: "skill",
  mcp: "plug",
  shared_table: "board",
  team_memory: "memory",
  im: "plug",
  doc: "file",
  office: "file",
  browser: "link",
};

function toolIcon(tool: string): IconName {
  return (
    TOOL_ICONS[tool] ?? (tool.startsWith("mcp__") || tool.startsWith("pi__") ? "plug" : "file")
  );
}

/** 与原消息关联的投递状态，以及最近一次正文请求的窗口占用。详细估算和实际输入分开展示。 */
export function RunDetails({ run }: { run: Run }) {
  const sample = run.context;
  const used = sample && (sample.input || sample.estimated);
  const label = {
    pending: "等待接收",
    accepted: "已接收，尚未确认使用",
    applied: "已纳入模型请求",
  };
  const reason = {
    fixed: "系统提示和工具占用较多",
    usage: "上次实际输入高于估算",
    history: "历史消息较长",
  };
  return (
    <>
      {run.inputs?.map(({ messageId, state }, index) => (
        <Link
          key={messageId}
          className="flex min-h-8 items-center gap-2 px-1 text-label-sm hover:text-foreground"
          to={messageSearch(messageId)}
        >
          <span className="text-brand">补充消息 {index + 1}</span>
          <span>
            {state !== "applied" && run.status === "cancelled"
              ? "任务已停止，未确认使用"
              : state === "pending" && run.endedAt
                ? "未确认送达"
                : label[state]}
          </span>
        </Link>
      ))}
      {sample && used !== undefined && (
        <details className="mb-2 px-1 text-label-sm tabular-nums">
          <summary className="cursor-pointer hover:text-foreground">
            上下文{sample.input ? "" : "约"} {used.toLocaleString()} /{" "}
            {sample.window.toLocaleString()} token
            {sample.compactions ? ` · 已压缩 ${sample.compactions} 次` : ""}
          </summary>
          <div className="mt-1 flex flex-col gap-1">
            <span>最近一次请求预留 {sample.reserved.toLocaleString()} token 回复</span>
            <span>
              估算分布 · 系统 {sample.system} · 工具定义 {sample.tools} · 历史 {sample.history} ·
              工具结果 {sample.results} · 图片 {sample.images}
            </span>
            {sample.reason && <span>压缩原因 · {reason[sample.reason]}</span>}
            {(sample.searches > 0 || sample.reads > 0) && (
              <span>
                找到工具 {sample.matches}/{sample.searches} 次 · 回读成功 {sample.readHits}/
                {sample.reads} 次
              </span>
            )}
            {sample.warnings > 0 && <span>已提醒 Bot 避免重复操作 {sample.warnings} 次</span>}
          </div>
        </details>
      )}
    </>
  );
}

/** 有执行步骤或任务信息时可以展开，只有耗时的旧记录保持原样。 */
export function WorkLog({
  steps,
  messageId,
  run,
}: {
  steps: readonly ToolPart[];
  messageId?: string;
  run?: Run | undefined;
}) {
  const now = useNow(run?.status === "running" || run?.status === "lost");
  const duration = run && workDuration(run, now);
  const running = steps.some((step) => step.state === "running");
  const { open, toggle } = useExpanded(`work:${messageId ?? run?.id ?? steps[0]?.id}`, running);
  const expandable = steps.length > 0 || !!run?.context || !!run?.inputs?.length;
  if (!expandable && !duration) return null;
  const label = duration ? `工作了 ${duration}` : "执行步骤";
  const failed = open ? steps.filter((step) => step.state === "error").length : 0;
  return (
    <div className="mb-1 flex min-w-0 flex-col self-stretch border-b border-border/60 text-body-sm text-muted-foreground">
      {expandable ? (
        <button
          type="button"
          aria-expanded={open}
          title={open ? "收起执行步骤" : "展开执行步骤"}
          onClick={toggle}
          className="flex min-h-10 cursor-pointer items-center gap-1 px-1 text-left transition-colors hover:text-foreground"
        >
          <span className="tabular-nums">{label}</span>
          <Icon name={open ? "chevron-down" : "chevron-right"} className="shrink-0" />
          {failed > 0 && <span className="ml-1 text-label-sm">{failed} 步出错</span>}
        </button>
      ) : (
        <span className="flex min-h-10 items-center px-1 tabular-nums">{label}</span>
      )}
      {open && run && <RunDetails run={run} />}
      {open && steps.length > 0 && <WorkSteps steps={steps} messageId={messageId} />}
    </div>
  );
}

/** 正常回复和失败详情共用同一份步骤列表及展开记录。 */
export function WorkSteps({
  steps,
  messageId,
}: {
  steps: readonly ToolPart[];
  messageId?: string | undefined;
}) {
  return (
    <ul className="flex min-w-0 flex-col pb-2 pl-1 text-foreground">
      {steps.map((step) => (
        <li key={step.id} className="min-w-0">
          <WorkStep part={step} choiceKey={`step:${messageId}:${step.id}`} />
        </li>
      ))}
    </ul>
  );
}

// 命令里各类片段的颜色。只有 `bash` 的命令上色，别的工具的参数不是 shell 命令。
const SHELL_COLORS: Record<ShellTokenKind, string> = {
  command: "text-brand",
  flag: "text-foreground",
  arg: "text-attention",
  string: "text-success",
  variable: "text-brand",
  operator: "text-muted-foreground",
  comment: "text-faint-foreground",
  plain: "",
};

// 展开后的完整命令：`bash` 的按 shell 语法上色，其余原样。
function Command({ tool, text }: { tool: string; text: string }) {
  if (tool !== "bash") return text;
  return highlightShell(text).map((token, i) =>
    token.kind === "plain" ? (
      token.text
    ) : (
      // 片段的顺序固定，下标就是稳定的 key。
      // oxlint-disable-next-line react/no-array-index-key
      <span key={i} className={SHELL_COLORS[token.kind]}>
        {token.text}
      </span>
    ),
  );
}

/** 工作记录里的一步：一行图标加命令，行尾是展开箭头；点了在下面展开完整的命令和输出。 */
function WorkStep({ part, choiceKey }: { part: ToolPart; choiceKey: string }) {
  const { open, toggle } = useExpanded(choiceKey);
  const { label, full } = stepText(part);
  const hasDetails = toolVisibility(part.tool) === "public";
  const rowClass = "flex w-full min-w-0 items-center gap-2 px-4 py-0.5 text-left text-label-md";
  const row = (
    <>
      <Icon
        name={toolIcon(part.tool)}
        className={cn("shrink-0", part.state === "error" && "text-destructive")}
      />
      <span className="min-w-0 truncate">{label}</span>
      <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
        {part.state === "running" && <WorkingDots />}
        {part.state === "error" && (
          <>
            {hasDetails && <span className="sr-only">失败</span>}
            <Icon name="close" className="text-destructive" />
          </>
        )}
        {hasDetails && (
          <Icon name={open ? "chevron-down" : "chevron-right"} className="text-faint-foreground" />
        )}
      </span>
    </>
  );
  if (!hasDetails) return <div className={cn(rowClass, "text-muted-foreground")}>{row}</div>;
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          rowClass,
          "cursor-pointer transition-colors hover:text-foreground",
          open ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {row}
      </button>
      {open && (
        <div className="mt-1 mb-3 flex min-w-0 flex-col gap-3 pr-4 pl-10">
          {full && (
            <pre className="font-mono text-mono-sm break-all whitespace-pre-wrap text-foreground">
              <Command tool={part.tool} text={full} />
            </pre>
          )}
          <WorkOutput part={part} />
        </div>
      )}
    </>
  );
}

// 大结果一次只渲染一段，翻页不重新执行工具。换页时重建正文，阅读位置回到这一段开头。
function WorkOutput({ part }: { part: ToolPart }) {
  const [page, setPage] = useState(0);
  const output = part.output ?? "";
  const size = 16000;
  const pages = Math.ceil(output.length / size);
  const edge = (i: number) => (/[\uDC00-\uDFFF]/.test(output[i] ?? "") ? i + 1 : i);
  const current = Math.min(page, Math.max(0, pages - 1));
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <pre
        key={current}
        className={cn(
          "max-h-80 overflow-auto font-mono text-mono-sm whitespace-pre-wrap break-all",
          output ? "text-foreground" : "text-muted-foreground",
        )}
      >
        {output.slice(edge(current * size), edge((current + 1) * size)) ||
          (part.state === "running" ? "还没有输出" : "没有输出")}
        {part.truncated && "\n\n这条旧记录只保存了部分输出。"}
      </pre>
      {pages > 1 && (
        <div className="flex items-center gap-3 text-label-sm text-muted-foreground">
          <button
            type="button"
            disabled={!current}
            className="min-h-8 cursor-pointer text-brand disabled:cursor-default disabled:text-faint-foreground"
            onClick={() => setPage(current - 1)}
          >
            上一段
          </button>
          <span className="tabular-nums" aria-live="polite">
            {current + 1} / {pages}
          </span>
          <button
            type="button"
            disabled={current + 1 >= pages}
            className="min-h-8 cursor-pointer text-brand disabled:cursor-default disabled:text-faint-foreground"
            onClick={() => setPage(current + 1)}
          >
            下一段
          </button>
        </div>
      )}
    </div>
  );
}
