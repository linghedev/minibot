/**
 * 一条回复只有一次任务计时。把散在正文中的执行步骤按顺序收在一起，交给 `components/chat/work-log.tsx` 展示。
 * 事件、成果卡片和 Bot 分派留在正文里，判断规则和 `components/chat/part-kinds.tsx` 里 `tool` 那一行一致。
 */
import {
  isDeviceTool,
  isOfficeWorkAction,
  toolVisibility,
  type OfficeWorkAction,
} from "@minibot/protocol";
import { type Message, messageText, type Part, type Run } from "@minibot/protocol/api";
import { connectionEventText, hidesToolLine, toolArgs } from "#lib/connections/connections.ts";
import { routineEventText } from "#lib/routines/routines.ts";
import { skillEventText } from "#lib/skills/skills.ts";
import { formatDuration } from "#lib/text/format.ts";
import { isFileDelivery } from "./deliverables.ts";
import { replyIssue, runResult } from "./run-result.ts";

/** 一次工具调用。 */
export type ToolPart = Extract<Part, { kind: "tool" }>;

/**
 * 这一段是不是工作记录里的一步。显示成事件行（例行任务、技能、连接、团队记忆的改动）、
 * 显示分派、换成成果卡片（成功的 `deliver`）或者不显示（`request_secret`）的工具调用不在其中。
 * @param parts 这条消息的全部段落，用来判断 `deliver` 有没有对应的成果
 */
function isWorkStep(part: Part, parts: readonly Part[]): part is ToolPart {
  if (
    part.kind !== "tool" ||
    isDeviceTool(part.tool) ||
    !!part.draft ||
    part.tool === "delegate_task" ||
    hidesToolLine(part)
  )
    return false;
  if (
    isFileDelivery(part) &&
    parts.some((p) => p.kind === "deliverable" && p.toolCallId === part.id)
  )
    return false;
  if (
    part.tool === "team_memory" &&
    part.state === "ok" &&
    (part.target === "append" || part.target === "replace")
  )
    return false;
  return !connectionEventText(part) && !routineEventText(part) && !skillEventText(part);
}

/**
 * 返回整条回复的执行步骤和正文。正文保留原下标，流式输出期间工具调用变成事件时，后面的卡片不用重建。
 */
export function splitWork(parts: readonly Part[]) {
  const steps: ToolPart[] = [];
  const body: { part: Part; index: number }[] = [];
  parts.forEach((part, index) => {
    if (isWorkStep(part, parts)) steps.push(part);
    else body.push({ part, index });
  });
  return { steps, body };
}

type ConfirmedDelegation = ToolPart & { delegation: NonNullable<ToolPart["delegation"]> };

function matchesDelegation(
  part: Part,
  source: Message,
  reply: Message,
): part is ConfirmedDelegation {
  return (
    part.kind === "tool" &&
    part.tool === "delegate_task" &&
    part.delegation?.messageId === reply.id &&
    source.id !== reply.id &&
    source.chatId === reply.chatId &&
    source.author.kind === "bot" &&
    reply.author.kind === "bot" &&
    part.delegation.botId === reply.author.id &&
    reply.reference?.id === source.id &&
    reply.reference.author.kind === "bot" &&
    reply.reference.author.id === source.author.id
  );
}

/** 从已加载的分派者回复中取出对应分派。普通引用只有来处，没有互相吻合的工具记录。 */
export function delegationOfReply(reply: Message, source: Message | undefined) {
  return source?.parts.find((part) => matchesDelegation(part, source, reply))?.delegation;
}

/** 分派确认后按子任务状态显示结果。回复还没加载时，可按确认的消息 id 定位。 */
export function delegationResult(part: ToolPart, source: Message, reply: Message | undefined) {
  if (!part.delegation)
    return {
      kind: part.state === "error" ? "rejected" : "unconfirmed",
      replyId: undefined,
    } as const;
  if (!reply)
    return {
      kind: part.state === "error" ? "resultMissing" : "assigned",
      replyId: part.delegation.messageId,
    } as const;
  if (!matchesDelegation(part, source, reply))
    return { kind: "assigned", replyId: undefined } as const;
  const kind = reply.run
    ? runResult(reply.run.status, reply.parts).kind
    : replyIssue(reply)
      ? "failed"
      : reply.parts.length > 0
        ? "succeeded"
        : "assigned";
  return {
    kind:
      kind === "succeeded" && (part.state === "error" || !messageText(reply))
        ? "resultMissing"
        : kind,
    replyId: reply.id,
  } as const;
}

/** 只给仍在处理或失联的任务计时。旧消息缺少结束时间时不拿当前时刻推算。 */
export function workDuration(run: Run, now: number): string | undefined {
  const end = run.endedAt ?? (run.status === "running" || run.status === "lost" ? now : undefined);
  return end === undefined ? undefined : formatDuration(end - run.startedAt);
}

// 收起时写成一句中文动作，展开后仍显示工具名和参数。
const TOOL_ACTIONS: Record<string, { done: string; doing: string; failed: string }> = {
  read: { done: "已读取", doing: "正在读取", failed: "读取" },
  write: { done: "已写入", doing: "正在写入", failed: "写入" },
  edit: { done: "已编辑", doing: "正在编辑", failed: "编辑" },
  deliver: { done: "已交付", doing: "正在交付", failed: "交付" },
  read_result: { done: "已读取工具原文", doing: "正在读取工具原文", failed: "读取工具原文" },
  tool_search: { done: "已查找连接工具", doing: "正在查找连接工具", failed: "查找连接工具" },
  memory_search: { done: "已查找记忆", doing: "正在查找记忆", failed: "查找记忆" },
  session_search: { done: "已查找历史消息", doing: "正在查找历史消息", failed: "查找历史消息" },
  web_search: { done: "已搜索", doing: "正在搜索", failed: "搜索" },
  fetch_content: { done: "已抓取网页", doing: "正在抓取网页", failed: "抓取网页" },
  get_search_content: { done: "已读取搜索结果", doing: "正在读取搜索结果", failed: "读取搜索结果" },
  source_check: { done: "已核查", doing: "正在核查", failed: "核查" },
};

const APP_ACTIONS = new Map([
  ["create", "创建应用"],
  ["environments", "查看运行环境"],
  ["test", "测试应用接口"],
  ["history", "查看应用历史"],
  ["edit", "修改应用"],
  ["update", "更新应用设置"],
  ["list", "查看应用列表"],
  ["read", "读取应用"],
  ["preview", "生成应用预览"],
  ["deploy", "发布应用"],
  ["rollback", "回退应用版本"],
  ["logs", "查看应用日志"],
  ["invoke", "调用应用"],
  ["delete", "删除应用"],
]);

const OFFICE_ACTIONS: Record<OfficeWorkAction, string> = {
  capabilities: "检查办公文档能力",
  read: "读取办公文档",
  create: "创建办公文档",
  edit: "编辑办公文档",
  convert: "转换办公文档",
  render: "渲染办公文档",
  recalculate: "重算工作簿",
};

function progressText(part: ToolPart): string {
  const action =
    part.tool === "app"
      ? (APP_ACTIONS.get(part.target) ?? "处理应用")
      : part.tool === "office" && isOfficeWorkAction(part.target)
        ? OFFICE_ACTIONS[part.target]
        : part.tool === "office"
          ? "处理办公文档"
          : part.tool === "browser"
            ? "操作浏览器"
            : part.tool === "computer"
              ? "操作电脑"
              : "操作设备";
  if (part.state === "running") return `正在${action}`;
  if (part.state === "error") return `${action}失败`;
  return `已${action}`;
}

/**
 * 一步在列表里的那行字和展开后的完整内容。
 * @returns `label`：一行里显示的，超长由界面省略；`full`：展开后放在输出上面的完整命令或参数，连接工具没有参数时是空字符串
 */
export function stepText(part: ToolPart): { label: string; full: string } {
  if (toolVisibility(part.tool) !== "public") return { label: progressText(part), full: "" };
  if (part.tool.startsWith("pi__")) {
    const name = part.tool.slice(4);
    return { label: `Pi · ${name}`, full: name };
  }
  if (part.mcp) {
    const args = toolArgs(part.target);
    return {
      label: `${part.mcp.connection} · ${part.mcp.tool} ${args.short}`.trim(),
      full: args.full,
    };
  }
  const full = part.tool === "bash" ? part.target : `${part.tool} ${part.target}`.trim();
  const action = TOOL_ACTIONS[part.tool];
  if (action) {
    const label =
      part.state === "running"
        ? `${action.doing} ${part.target}`
        : part.state === "error"
          ? `${action.failed} ${part.target} 失败`
          : `${action.done} ${part.target}`;
    return { label, full };
  }
  return { label: full, full };
}
