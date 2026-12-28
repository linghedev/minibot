/** 今日简报只引用当前成员参与的对话。设备决定由网页合并本人的私有请求，不能从这里取得。 */
import type { RunStatus } from "./messages.ts";

/** 今日结束或还在执行的回复。重试沿用回复编号，时间取最后一次结束或开始的时刻。 */
export type BriefingRun = {
  chatId: string;
  botId: string;
  messageId: string;
  at: number;
  status: Exclude<RunStatus, "cancelled">;
};

/** 按来源区分编号。例行任务用发生记录编号，凭证用连接编号，普通任务用原回复编号。 */
export type BriefingItem = { id: string; chatId: string; at: number } & (
  | { kind: "reply"; botId: string; messageId: string; status: "failed" | "partial" }
  | { kind: "credential"; name: string; messageId: string }
  | {
      kind: "draft";
      name: string;
      botId: string;
      messageId: string;
      state: "pending" | "failed" | "unknown";
    }
  | {
      kind: "routine";
      name: string;
      botId: string;
      routineId: string;
      status: "missed" | "failed" | "partial";
      messageId?: string | undefined;
    }
);

/** 团队时区的当日结果和当前任务分别计数。待处理不限当天，按发生时间倒序。 */
export type Briefing = {
  timezone: string;
  asOf: number;
  today: Record<BriefingRun["status"], number>;
  activity: BriefingRun[];
  pending: BriefingItem[];
  /** 投递未结束时网页短暂轮询，不把发送中的草稿当作待处理。 */
  hasSendingDrafts?: true;
  /** 团队主动设置且当月已达到的提醒。只用于网页展示，不计入待办。 */
  usageAlerts?: { botId: string; monthlyTokens: number; used: number }[];
};
