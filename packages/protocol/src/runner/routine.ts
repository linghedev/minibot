/**
 * `routine` 工具的参数（PRD 4.6 节）。这里只校验字段齐不齐、类型对不对；cron 写得对不对、时间是否已经过去这类要看内容的检查
 * 在 server 的处理函数里做，那里能把原因回给模型。
 *
 * 参数里没列出的字段原样留在解析结果里（`looseObject`）。
 */
import { z } from "zod";
import { filled, looseObject } from "#common/fields.ts";
import { watchRuleSchema } from "#common/watch.ts";

/**
 * 例行任务的定时触发：`cron` 是 5 段的 cron 表达式；`at` 是一次性的时间（ISO 8601），触发后例行任务自动删除。
 * `at` 不带时区偏移时，和 `cron` 一样按 `timezone`（IANA 时区名）解释；`timezone` 不写就用团队默认时区。
 * `cron` 和 `at` 恰好有一个，都不能为空。
 */
export const routineScheduleSchema = z.union([
  looseObject({
    cron: filled,
    at: z.undefined().optional(),
    timezone: filled.optional(),
  }),
  looseObject({
    at: filled,
    cron: z.undefined().optional(),
    timezone: filled.optional(),
  }),
]);

/** 例行任务的定时触发，见 `routineScheduleSchema`。 */
export type RoutineSchedule = z.infer<typeof routineScheduleSchema>;

/**
 * `routine` 工具的参数（PRD 4.6 节）。操作的都是发起调用的那个 Bot 名下的例行任务，发到哪个对话由 server 按任务所在的对话决定，
 * 所以这里没有 Bot 和对话。
 * - `create`：`schedule` 和 `webhook: true` 至少有一样。
 * - `update`：只带要改的字段。`watch: null` 取消监控，`schedule: null` 去掉定时触发，`webhook: false` 关掉 webhook；
 *   改完之后是否还剩一种触发方式，这里判断不了，由 server 检查。
 */
export const routineArgsSchema = z.discriminatedUnion("action", [
  looseObject({
    action: z.literal("create"),
    name: filled,
    instruction: filled,
    schedule: routineScheduleSchema.optional(),
    webhook: z.boolean(),
    watch: watchRuleSchema.optional(),
  }).refine(
    (args) => args.schedule !== undefined || args.webhook,
    "schedule 和 webhook: true 至少要有一样",
  ),
  looseObject({ action: z.literal("list") }),
  looseObject({
    action: z.literal("update"),
    id: filled,
    name: filled.optional(),
    instruction: filled.optional(),
    schedule: routineScheduleSchema.nullable().optional(),
    webhook: z.boolean().optional(),
    watch: watchRuleSchema.nullable().optional(),
  }),
  looseObject({ action: z.literal("delete"), id: filled }),
]);

/** `routine` 工具的参数，各个动作见 `routineArgsSchema`。 */
export type RoutineArgs = z.infer<typeof routineArgsSchema>;
