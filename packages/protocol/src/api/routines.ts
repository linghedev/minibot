/**
 * 例行任务（PRD 4.6）的定义、发生记录和网页操作。创建和修改仍由 Bot 在对话里完成。
 * 发生记录以触发时的定义为准，任务自动删除或改名后仍可核对原指令。
 */
import { z } from "zod";
import type { WatchRule } from "#common/watch.ts";
import { limitParam, textField } from "./fields.ts";
import type { RunStatus } from "./messages.ts";

/**
 * 例行任务（PRD 4.6）。`schedule` 和 `webhook` 至少有一个。只能由 Bot 创建和修改，网页只能查看、启用停用、删除、立即触发。
 */
export type Routine = {
  /** 更新任务定义后旧授权失效。 */
  revision?: number;
  /** 网页核对授权时显示任务实际维护的文档。绑定和解绑都会改变定义版本。 */
  document?: { id?: string; title: string; paused: boolean };
  /** 只展示公开设备名称，个人设备仅显示是否缺少授权。 */
  devices?: {
    name?: string;
    status: "authorized" | "offline" | "missing" | "unknown";
    via: "schedule" | "manual" | "webhook";
  }[];
  id: string;
  botId: string;
  name: string;
  instruction: string;
  /** `timezone` 总是有值：创建时没写的，这里是团队默认时区。`text` 是 cron 的中文说法，如「工作日 09:00」。 */
  schedule?:
    | { kind: "cron"; cron: string; text: string; timezone: string }
    | { kind: "once"; at: number; timezone: string };
  /** 完整的 webhook 地址：`<server 地址>/hook/<随机串>`。 */
  webhook?: string;
  /** 定期读取来源，满足条件时才触发 Bot。 */
  watch?: WatchRule;
  /** 只显示当前版本的检查状态。没有 baselineAt 表示还未取得首次成功的读数。 */
  watchState?: { baselineAt?: number; checkedAt?: number; failed: boolean };
  /** 一次性计划因漏跑停用时，列表和执行记录只能领取同一条记录。 */
  missedOnce?: { id: string; claimed: boolean };
  /** 触发时把指令发到哪个对话。 */
  chatId: string;
  enabled: boolean;
  /** 下次定时触发的时间；停用、或只有 webhook 时没有。 */
  nextAt?: number;
  lastAt?: number;
  /** 上一次触发的结果：被唤醒的 Bot 都做完之前是 `running`，有一个失败（含机器离线）就是 `failed`。 */
  lastStatus?: RunStatus;
  /** 累计触发次数。 */
  count: number;
};

/** `PATCH /api/routines/:id` 的请求体：`enabled` 是启用（`true`）或停用（`false`），不是布尔值时 400。没列出的字段去掉。 */
export const updateRoutineBodySchema = z.object({
  enabled: z.boolean({ error: "enabled 要是 true 或 false" }),
});

/** `PATCH /api/routines/:id` 的请求体，见 `updateRoutineBodySchema`。 */
export type UpdateRoutineBody = z.infer<typeof updateRoutineBodySchema>;

/** `POST /api/routines/:id/trigger` 的响应：这次触发的触发标记，对话里这一组消息的 `fireId` 等于它。 */
export type TriggerResult = { fireId: string };

/** 一次真实触发或一段错过的计划。时间均为毫秒，补跑沿用原记录和计划时间。 */
export type RoutineOccurrence = {
  id: string;
  routineId: string;
  botId: string;
  chatId: string;
  revision: number;
  name: string;
  instruction: string;
  timezone: string;
  via: "schedule" | "manual" | "webhook" | "makeup";
  status: Exclude<RunStatus, "lost"> | "missed" | "interrupted";
  scheduledAt?: number;
  /** 连续错过多次时，最后一次错过的计划时间。 */
  missedThrough?: number;
  startedAt?: number;
  endedAt?: number;
  fireId?: string;
  /** 对话里的触发消息，同一次的回复也带有相同的 fireId。 */
  messageId?: string;
  replyIds: string[];
  /** 插话由忙碌中的 Bot 在原任务里处理；它的回复可能早于本次触发。 */
  steers?: {
    botId: string;
    name: string;
    delivery: "pending" | "accepted" | "applied";
    status: Exclude<RunStatus, "lost">;
    replyId?: string;
  }[];
  reason?: string;
  /** 仅错过的记录可补跑，不能补跑时说明原因。 */
  makeupBlocked?: string;
};

const historyKey = textField("记录编号", { max: 128 }).refine(
  (id) => !id.includes("\0"),
  "记录编号包含无效字符",
);

/** 默认取最近二十条。before 用上一页末条的编号，occurrence 用来直接打开简报指向的记录。 */
export const routineHistoryQuerySchema = z.object({
  before: historyKey.optional(),
  limit: limitParam(100).optional(),
  routineId: historyKey.optional(),
  occurrence: historyKey.optional(),
});

/** 按 Bot 查询历史，可限定到一条例行任务或一条发生记录。 */
export type RoutineHistoryQuery = z.infer<typeof routineHistoryQuerySchema>;

/** 从新到旧排列，继续翻页时沿用筛选条件。 */
export type RoutineHistoryPage = { items: RoutineOccurrence[]; hasMore: boolean };

/** 立即检查仅在需要提醒或报告检查失败时发消息。 */
export type RoutineCheckResult =
  | { kind: "quiet"; error?: string }
  | { kind: "notify" | "failure"; fireId: string };

/** 历史和补跑按发生记录定位，立即检查按仍然有效的任务定义定位。 */
export type RoutineHistoryApi = {
  "GET /api/bots/:id/routines/history": {
    query: RoutineHistoryQuery;
    response: RoutineHistoryPage;
  };
  "POST /api/routine-occurrences/:id/makeup": { response: TriggerResult };
  "POST /api/routines/:id/check": { response: RoutineCheckResult };
};
