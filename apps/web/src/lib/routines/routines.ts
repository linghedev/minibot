/**
 * 例行任务的目标对话怎么显示、立即触发后跳到哪里，Bot 改了例行任务时对话里的事件行写什么。不依赖 React，
 * 例行任务页、对话和测试共用。
 * 目标对话只有两种：这个 Bot 自己的对话，或者某个群聊；群聊被删掉后例行任务可能还指着它。
 */
import type { Bot, Chat, Part, Routine } from "@minibot/protocol/api";

/** 定时规则与一次性时间都使用调度时区，避免把浏览器本地时间当成执行时间。 */
export function scheduleText(routine: Pick<Routine, "schedule">) {
  const s = routine.schedule;
  if (!s) return undefined;
  if (s.kind === "cron") return `${s.text}（${s.timezone}）`;
  try {
    const at = new Intl.DateTimeFormat("zh-CN", {
      timeZone: s.timezone,
      dateStyle: "medium",
      timeStyle: "short",
      hourCycle: "h23",
    }).format(s.at);
    return `${at}（${s.timezone}），只触发一次`;
  } catch {
    // 浏览器的时区表可能比服务端旧，改用含 UTC 标识的绝对时间。
    return `${new Date(s.at).toISOString()}，只触发一次`;
  }
}

/** 例行任务发到哪里：`own` 是这个 Bot 自己的对话，`group` 是群聊，`gone` 是对话列表里已经没有它了。 */
export type RoutineTarget =
  | { kind: "own" }
  | { kind: "group"; chatId: string; name: string }
  | { kind: "gone" };

/**
 * 找出例行任务的目标对话。
 * @param chats 对话列表；还没取到时给 `undefined`，这时群聊一律算 `gone`
 */
export function routineTarget(
  routine: Pick<Routine, "chatId">,
  bot: Pick<Bot, "chatId">,
  chats: readonly Chat[] | undefined,
): RoutineTarget {
  if (routine.chatId === bot.chatId) return { kind: "own" };
  const chat = chats?.find((c) => c.id === routine.chatId);
  return chat?.kind === "group"
    ? { kind: "group", chatId: chat.id, name: chat.name }
    : { kind: "gone" };
}

/** 卡片上「发到」后面的文字。 */
export function routineTargetText(target: RoutineTarget): string {
  if (target.kind === "own") return "自己的对话";
  if (target.kind === "group") return `群聊 # ${target.name}`;
  return "已删除的对话";
}

const ACTION_TEXT = { create: "已创建", update: "已修改", delete: "已删除" } as const;
// 加 `routine` 字段之前存下的消息里，按 id 修改、删除的工具调用 `target` 是 id，不能当名称显示。
const ROUTINE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Bot 的 `routine` 工具调用在对话里显示成居中事件行时的文字（DESIGN.md「居中的事件行」）。
 * @returns 成功创建、修改、删除时是「已创建例行任务「每日提醒」」这样的一句；旧消息没有 `routine` 字段，
 *   `target` 是名称时写「例行任务「每日提醒」已保存」。别的工具、查看列表、还在执行、失败、只有 id 的旧消息返回
 *   `undefined`，照常显示成一行工具调用
 */
export function routineEventText(part: Extract<Part, { kind: "tool" }>): string | undefined {
  if (part.tool !== "routine" || part.state !== "ok") return undefined;
  if (part.routine) return `${ACTION_TEXT[part.routine.action]}例行任务「${part.routine.name}」`;
  if (part.target && !ROUTINE_ID.test(part.target)) return `例行任务「${part.target}」已保存`;
  return undefined;
}
