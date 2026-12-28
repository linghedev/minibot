/**
 * 模型用量按团队时区统计。Bot 任务和自动接话判断分开计次，价格只能按当前目录估算，
 * 不返回群聊消息、任务指令或模型配置。月度提醒只供成员查看。
 */
import { z } from "zod";

const botId = z
  .string({ error: "请指定 Bot" })
  .trim()
  .regex(/^[^\s\0]{1,200}$/, "请指定 Bot");

/** 周一开始算本周。省略 Bot 时查整个团队，指定 Bot 时只查它实际执行的任务。 */
export const usageQuerySchema = z.object({
  period: z.enum(["today", "week", "month"], { error: "请选择今天、本周或本月" }).default("month"),
  botId: botId.optional(),
});

/** 查询参数经 `usageQuerySchema` 校验、补齐默认值后的结果。 */
export type UsageQuery = z.infer<typeof usageQuerySchema>;

/** 四类 token 各自独立。费用按当前模型目录的基础单价估算，单位美元；没有覆盖任何记录时省略金额。 */
export type UsageTotals = {
  runs: number;
  selections: number;
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  /** 模型、单价或用量不详，未计入估算的次数。 */
  uncovered: number;
  estimatedUsd?: number;
};

/** 同名例行任务按编号区分。旧任务没有记录模型时，模型分组没有编号。 */
export type UsageGroup = UsageTotals & { id?: string; name: string };

/** 接话判断已计入合计和对应模型，单列供核对，不分摊给 Bot。只有本月返回已开启的提醒。 */
export type UsageReport = {
  period: UsageQuery["period"];
  timezone: string;
  total: UsageTotals;
  selection: UsageTotals;
  bots: UsageGroup[];
  models: UsageGroup[];
  routines: UsageGroup[];
  reminders: { botId: string; monthlyTokens: number }[];
};

const thresholdError = "每月提醒的 token 数要填正整数";

/** 每个 Bot 一项团队共享的提醒。传 null 关闭，提醒不限制执行。 */
export const usageReminderSchema = z.object({
  botId,
  monthlyTokens: z.int({ error: thresholdError }).positive(thresholdError).nullable(),
});

/** 设置或关闭月度提醒的请求体，见 `usageReminderSchema`。 */
export type UsageReminder = z.infer<typeof usageReminderSchema>;

/** 两个接口都需要登录，读取和设置范围均为当前团队。 */
export type UsageApi = {
  "GET /api/usage": { query: UsageQuery; response: UsageReport };
  "PUT /api/usage/reminder": { body: UsageReminder; response: { ok: true } };
};
