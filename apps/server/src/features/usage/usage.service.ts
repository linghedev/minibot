/**
 * 读取团队时区后，在同一个只读事务中汇总任务、接话判断和提醒，防止跨日或并发写入使统计不一致。
 * 提醒不参与任务派发；接话用量在判断结束后独立写入。
 */
import type { UsageQuery, UsageReminder, UsageReport } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import type { Models } from "#core/llm/llm.ts";
import { catalogRates } from "#core/llm/pricing.ts";
import { presentUsage } from "./usage.presenter.ts";
import {
  hasBot,
  preserveRunUsage,
  reachedReminders,
  insertSelection,
  reminders,
  runUsage,
  selectedUsage,
  setReminder,
  type SelectionInput,
} from "./usage.repository.ts";

/** `createUsageService` 建好的用量查询、接话记录和月度提醒。 */
export type UsageService = ReturnType<typeof createUsageService>;

/** 每次查询重新读取团队默认时区。测试可以固定统计截止时刻，正式查询使用数据库的事务时间。 */
export function createUsageService(deps: {
  db: Db;
  models: Models;
  defaultTimezone: () => Promise<string>;
  now?: () => Date;
}) {
  const { db, models } = deps;
  return {
    /** 群聊或 Bot 已停止派发，和删除操作在同一事务中保留历史计量。 */
    preserve: preserveRunUsage,
    /** 网页简报沿用自己的团队日期，不计算模型价格或自动接话判断。 */
    reached: (timezone: string, at: number) => reachedReminders(db, timezone, new Date(at)),
    /** 只有调用过接话模型才记录，没有选到 Bot 也记录。相同消息编号只接受第一份用量。 */
    recordSelection(input: SelectionInput): Promise<void> {
      return insertSelection(db, input, deps.now?.());
    },

    /** 任务按开始时间归属，任务结束后才有完整用量。指定不存在的 Bot 时抛出错误。 */
    async read(query: UsageQuery): Promise<UsageReport> {
      const timezone = await deps.defaultTimezone();
      const window = { ...query, timezone, at: deps.now?.() };
      const data = await db.transaction(
        async (tx) => {
          if (query.botId && !(await hasBot(tx, query.botId)))
            throw new AppError("not-found", "没有这个 Bot");
          return {
            runs: await runUsage(tx, window),
            selections: query.botId ? [] : await selectedUsage(tx, window),
            reminders: query.period === "month" ? await reminders(tx, query.botId) : [],
          };
        },
        { isolationLevel: "repeatable read", accessMode: "read only" },
      );
      return presentUsage(query, timezone, data.runs, data.selections, data.reminders, (ref) =>
        catalogRates(models, ref),
      );
    },

    /** 只更改这个 Bot 的展示提醒，关闭后不再保留阈值。 */
    async updateReminder(input: UsageReminder): Promise<void> {
      if (!(await hasBot(db, input.botId))) throw new AppError("not-found", "没有这个 Bot");
      await setReminder(db, input);
    },
  };
}
