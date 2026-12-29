/** 用消息段落的原始顺序还原任务。展示、复制和继续处理共用一份可公开的记录。 */
import { toolVisibility, usesDeviceCopy } from "@minibot/protocol";
import type { Message, Part } from "@minibot/protocol/api";
import { hidesToolLine } from "#lib/connections/connections.ts";
import { stepText } from "#lib/chats/work-log.ts";
import { replyIssue, RUN_STATUS_TEXT, runResult } from "#lib/chats/run-result.ts";

/** 结果保留原文供复制。没有公开结果时只显示说明。 */
export type ReplayStep = {
  id: string;
  title: string;
  input?: string;
  output?: string;
  note?: string;
  failed?: boolean;
};

function toolStep(part: Extract<Part, { kind: "tool" }>): ReplayStep {
  const id = "tool:" + part.id;
  const failed = part.state === "error";
  if (part.imDraft)
    return { id, failed, title: "外发草稿", note: "请在原卡片核对草稿和发送回执。" };
  if (
    usesDeviceCopy(part.tool, part.target) ||
    part.draft ||
    toolVisibility(part.tool) !== "public"
  )
    return {
      id,
      failed,
      title: part.draft
        ? "技能草案"
        : usesDeviceCopy(part.tool, part.target)
          ? "处理设备文件"
          : stepText(part).label,
      note: failed ? "失败原因未公开" : "输入和输出未公开",
    };
  const { label, full } = stepText(part);
  return {
    id,
    failed,
    title:
      part.tool === "skill"
        ? "技能 · " + part.target.replace(/^use /, "")
        : failed
          ? label.replace(/ 失败$/, "")
          : label,
    input: part.delegation?.task ?? full,
    output: part.output ?? "",
    note: part.truncated
      ? "这条记录只保存了部分输出。"
      : part.output
        ? ""
        : failed
          ? "没有记录失败原因"
          : "没有记录输出",
  };
}

/** 旧消息没有任务引用时不猜测相邻消息的归属。结束状态独立于工具是否成功。 */
export function replaySteps(message: Message): ReplayStep[] {
  const { run, parts, reference } = message;
  if (!run) return [];
  const steps: ReplayStep[] = [
    {
      id: "task",
      title: "收到任务",
      output: reference?.text ?? "",
      note: reference?.hasAttachments
        ? "继续时需重新添加附件。"
        : reference?.text
          ? ""
          : "这条记录没有保存原任务。",
    },
  ];
  const result = runResult(run.status, parts);
  const issue = replyIssue(message);
  for (const [index, part] of parts.entries()) {
    const id = "part:" + index;
    switch (part.kind) {
      case "tool":
        if (!hidesToolLine(part)) steps.push(toolStep(part));
        break;
      case "retry":
        if (part.mode === "manual" && part.reason)
          steps.push({
            id: id + ":error",
            title: "上次执行失败",
            failed: true,
            output: part.reason,
          });
        steps.push({
          id,
          title: part.mode === "manual" ? "手动重试" : "模型自动重试",
          note:
            part.mode === "auto"
              ? "预计重试时间 " + new Date(part.retryAt).toLocaleTimeString("zh-CN")
              : "重新发送原任务",
        });
        break;
      case "text":
        if (part.text.trim())
          steps.push({
            id,
            title:
              !run.resultUnsaved && run.status === "succeeded" && index === parts.length - 1
                ? "最终回复"
                : "中间回复",
            output: part.text,
          });
        break;
      case "notice":
        if (!issue || index !== parts.length - 1)
          steps.push({ id, title: "任务提示", output: part.text });
        break;
      case "deliverable":
        steps.push(
          part.removed
            ? { id, title: "交付文件", note: "成果已删除" }
            : {
                id,
                title: "交付文件",
                output: [part.file.name, part.note].filter(Boolean).join("\n"),
              },
        );
        break;
      case "doc":
        steps.push({
          id,
          title: "交付文档",
          output: [part.title, part.summary].filter(Boolean).join("\n"),
        });
        break;
      case "secret":
        steps.push({ id, title: "请求凭证", note: "凭证内容不公开" });
        break;
    }
  }
  if (issue || steps.length === 1 || result.kind === "waiting")
    steps.push({
      id: "end",
      title: run.resultUnsaved && issue ? issue.title : RUN_STATUS_TEXT[result.kind],
      failed: !!issue && issue.kind !== "cancelled",
      output: issue?.detail || RUN_STATUS_TEXT[result.kind],
    });
  return steps;
}

/** 截断时不拆开代理对。 */
export function excerpt(text: string, limit = 1200) {
  return text.length > limit ? text.slice(0, limit).replace(/[\uD800-\uDBFF]$/, "") + "…" : text;
}

/** 优先保留原任务和所选步骤，剩余篇幅从近到远分配。记录中出现的提及不能唤醒群里其他 Bot。 */
export function continuation(steps: ReplayStep[], index: number, mention?: string) {
  const lines: string[] = [];
  let remaining = 15000;
  for (let i = index; i > 0; i--) {
    const step = steps[i]!;
    const line = [
      i + 1 + ". " + excerpt(step.title, 160),
      step.failed ? "执行失败" : "",
      step.input && excerpt(step.input, 600),
      step.output && excerpt(step.output, i === index ? 4000 : 1000),
      step.note,
    ]
      .filter(Boolean)
      .join("\n");
    if (line.length > remaining) {
      lines.unshift("（已省略较早的步骤）");
      break;
    }
    lines.unshift(line);
    remaining -= line.length + 1;
  }
  const context = [
    "原任务：" + excerpt(steps[0]?.output || "未保存，请先向我确认。", 1200),
    ...lines,
  ].join("\n");
  return (
    (mention ? "@" + mention + "\n" : "") +
    "请从第 " +
    (index + 1) +
    " 步继续处理。先核对当前进度，避免重复已完成的操作。以下是之前的执行记录：\n" +
    (mention ? context.replaceAll("@", "＠") : context)
  );
}
