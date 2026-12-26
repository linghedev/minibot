/**
 * 工作记录（DESIGN.md「工作记录」）：一条回复里连续的工具调用，先收起成一句灰色的摘要，点开是一列单行的步骤，
 * 再点某一步，在它下面显示完整的命令和输出。哪些段落算作一步、摘要怎么写，见 `lib/chats/work-log.ts`。
 *
 * 还有步骤在执行时默认展开，全部结束后默认收起；成员点过之后以成员的选择为准，不再跟着状态变。
 */
import { useExpanded } from "./session.tsx";
import { Icon, type IconName } from "#components/graphics/icon.tsx";
import { WorkingDots } from "#components/status.tsx";
import { highlightShell, type ShellTokenKind } from "#lib/text/shell-highlight.ts";
import { stepText, type ToolPart, workSummary } from "#lib/chats/work-log.ts";
import { cn } from "#lib/utils.ts";

const TOOL_ICONS: Partial<Record<string, IconName>> = {
  bash: "terminal",
  read: "file",
  write: "edit",
  edit: "edit",
  web_search: "link",
  fetch_content: "link",
  get_search_content: "link",
  source_check: "link",
  deliver: "file",
  routine: "clock",
  skill: "skill",
  mcp: "plug",
  team_memory: "memory",
};

function toolIcon(tool: string): IconName {
  return (
    TOOL_ICONS[tool] ?? (tool.startsWith("mcp__") || tool.startsWith("pi__") ? "plug" : "file")
  );
}

/**
 * 一段工作记录。
 * @param props.steps 连续的工具调用，至少一步，都是 `isWorkStep` 认可的
 */
export function WorkLog({ steps, messageId }: { steps: readonly ToolPart[]; messageId?: string }) {
  const summary = workSummary(steps);
  const { open, toggle } = useExpanded(`work:${messageId}:${steps[0]?.id}`, summary.running);
  return (
    <div className="flex min-w-0 flex-col self-stretch">
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className="flex w-full min-w-0 cursor-pointer items-center gap-1.5 px-4 py-0.5 text-left text-label-md text-muted-foreground transition-colors hover:text-foreground"
      >
        <Icon name={toolIcon(summary.leading)} className="shrink-0" />
        <span className="min-w-0 truncate">{summary.text}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {open && summary.failed > 0 && <span>{summary.failed} 步出错</span>}
          {summary.running && <WorkingDots />}
          <Icon name={open ? "chevron-down" : "chevron-right"} className="text-faint-foreground" />
        </span>
      </button>
      {open && (
        <ul className="flex min-w-0 flex-col pl-4">
          {steps.map((step) => (
            <li key={step.id} className="min-w-0">
              <WorkStep part={step} choiceKey={`step:${messageId}:${step.id}`} />
            </li>
          ))}
        </ul>
      )}
    </div>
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
  return (
    <>
      <button
        type="button"
        aria-expanded={open}
        onClick={toggle}
        className={cn(
          "flex w-full min-w-0 cursor-pointer items-center gap-2 px-4 py-0.5 text-left text-label-md transition-colors hover:text-foreground",
          open ? "text-foreground" : "text-muted-foreground",
        )}
      >
        <Icon
          name={toolIcon(part.tool)}
          className={cn("shrink-0", part.state === "error" && "text-destructive")}
        />
        <span className="min-w-0 truncate">{label}</span>
        <span className="ml-auto flex shrink-0 items-center gap-1.5 pl-2">
          {part.state === "running" && <WorkingDots />}
          {part.state === "error" && (
            <>
              <span className="sr-only">失败</span>
              <Icon name="close" className="text-destructive" />
            </>
          )}
          <Icon name={open ? "chevron-down" : "chevron-right"} className="text-faint-foreground" />
        </span>
      </button>
      {open && (
        <div className="mt-1 mb-3 flex min-w-0 flex-col gap-3 pr-4 pl-10">
          {full && (
            <pre className="font-mono text-mono-sm break-all whitespace-pre-wrap text-foreground">
              <Command tool={part.tool} text={full} />
            </pre>
          )}
          <pre
            className={cn(
              "max-h-80 overflow-auto font-mono text-mono-sm whitespace-pre-wrap break-all",
              part.output ? "text-foreground" : "text-muted-foreground",
            )}
          >
            {part.output || (part.state === "running" ? "还没有输出" : "没有输出")}
            {part.truncated && "\n\n输出超过 4 KB，已截断。完整内容在这台机器的工作日志里。"}
          </pre>
        </div>
      )}
    </>
  );
}
