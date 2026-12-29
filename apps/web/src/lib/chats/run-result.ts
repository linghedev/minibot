/**
 * 对话、例行任务和浏览器通知共用的任务用词。任务的成败以 server 上报的状态为准。
 * 工具可能报错后换个办法做成，不能用失败步数或回复里的关键词猜测任务结果。
 */
import type { Message, Part, RunStatus } from "@minibot/protocol/api";

/** 回复中的凭证和成果可补充任务本身的状态。 */
export const RUN_STATUS_TEXT = {
  running: "正在处理",
  succeeded: "已完成",
  failed: "执行失败",
  cancelled: "已停止",
  lost: "失联",
  waiting: "等待你的回复",
  partial: "部分完成",
} satisfies Record<RunStatus | "waiting", string>;

/**
 * 任务未完成时，server 把原因放在回复末尾。失败前已交付文件也算部分完成。
 * 等待填写的凭证只改变成功结束后的提示，其他状态按任务本身显示。
 */
export function runResult(status: RunStatus, parts: readonly Part[]) {
  if (status === "partial") {
    const last = parts.at(-1);
    return {
      kind: "partial",
      detail: last?.kind === "notice" ? last.text : "回答未完成。",
    } as const;
  }
  if (status === "failed") {
    const last = parts.at(-1);
    const reason = last?.kind === "notice" ? last.text.replace(/^任务失败[：。]/, "").trim() : "";
    const count = parts.filter((part) => part.kind === "deliverable").length;
    return {
      kind: count ? "partial" : "failed",
      detail: [
        count ? `执行失败前已交付 ${count} 个文件。` : "",
        reason || "没有收到具体的失败原因。",
      ]
        .filter(Boolean)
        .join("\n"),
    } as const;
  }
  if (
    status === "succeeded" &&
    parts.some((part) => part.kind === "secret" && part.state === "waiting")
  )
    return { kind: "waiting" } as const;
  return { kind: status };
}

/** 未完成、失败、停止或未派发的回复才显示提示。原始原因留在详情里。 */
export function replyIssue(message: Message) {
  if (message.author.kind !== "bot") return undefined;
  const { run, parts } = message;
  if (run?.resultUnsaved)
    return {
      kind: run.status === "cancelled" ? "cancelled" : "failed",
      title: run.status === "cancelled" ? "已停止 · 回复未完整保存" : "回复未完整保存",
      detail: "操作可能已经生效，请先核对文件、工作记录或发送回执，避免重复执行。",
    } as const;
  if (run?.status === "cancelled")
    return { kind: "cancelled", title: RUN_STATUS_TEXT.cancelled, detail: "" } as const;
  const last = parts.at(-1);
  const notice = last?.kind === "notice" ? last.text.trim() : "";
  if (run ? run.status !== "failed" && run.status !== "partial" : parts.length !== 1 || !notice)
    return undefined;
  const result = run ? runResult(run.status, parts) : undefined;
  const detail = result?.detail ?? notice;
  const reason = notice.replace(/^任务失败[：。]/, "").trim();
  const kind = result?.kind === "partial" ? "partial" : "failed";
  const title = reasonTitle(reason || (kind === "partial" ? "回答未完成" : ""));
  return { kind, title: kind === "partial" ? `部分完成 · ${title}` : title, detail } as const;
}

function reasonTitle(reason: string): string {
  if (/insufficient[_ -]quota|quota exceeded/i.test(reason)) return "模型额度已用尽";
  if (/\b(?:429|rate[_ -]?limit(?:ed)?|overloaded|too many requests)\b/i.test(reason))
    return "模型服务繁忙";
  if (/\b(?:timeout|timed out|ETIMEDOUT|504)\b/i.test(reason)) return "请求超时";
  if (/\b(?:invalid[_ -]api[_ -]key|authentication[_ -]error)\b/i.test(reason))
    return "模型认证失败";
  return reason.split(/[。\n]/, 1)[0]?.trim() || RUN_STATUS_TEXT.failed;
}
