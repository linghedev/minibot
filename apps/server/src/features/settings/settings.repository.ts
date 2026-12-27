/**
 * 全团队设置的数据库查询：`settings` 表里唯一的那一行。读、第一次启动时插入、改默认模型和默认时区、换加入密钥、
 * 退出 provider 时清掉默认模型。本功能的 `settings.service.ts`、`join-key.service.ts`、`providers.service.ts` 共用。
 */
import { sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { settings } from "#core/db/schema/index.ts";

/** `settings` 表的那一行。 */
export type SettingsRow = typeof settings.$inferSelect;

/** 成员能在设置里改的列，只改写了的。 */
export type SettingsChanges = {
  defaultModel?: string;
  defaultTimezone?: string;
  webTools?: SettingsRow["webTools"];
};

/** 插入那一行；已经有了时什么都不做，所以多个进程同时第一次启动也只有一行。 */
export async function insertSettingsRow(
  db: Executor,
  values: { joinKey: string; defaultTimezone: string },
): Promise<void> {
  await db.insert(settings).values(values).onConflictDoNothing();
}

/** 读取设置，未初始化时返回 undefined。修改前用行锁确定旧值，使撤权与本次变更使用同一份依据。 */
export async function findSettingsRow(
  db: Executor,
  lock = false,
): Promise<SettingsRow | undefined> {
  const query = db.select().from(settings);
  const [row] = await (lock ? query.for("no key update") : query);
  return row;
}

/** 只更新传入的团队配置。`changes` 不能是空的（空的 `set` 是一条不合法的 SQL）。 */
export async function updateSettingsRow(db: Executor, changes: SettingsChanges): Promise<void> {
  await db.update(settings).set(changes);
}

/** 换存着的加入密钥。 */
export async function updateJoinKey(db: Executor, joinKey: string): Promise<void> {
  await db.update(settings).set({ joinKey });
}

/**
 * 默认模型是这个 provider 的模型时把它清空。
 * @returns 清空了没有
 */
export async function clearDefaultModelOf(db: Executor, providerId: string): Promise<boolean> {
  // provider 的 id 里可能有 `_`、`%`，不用 LIKE。
  const cleared = await db
    .update(settings)
    .set({ defaultModel: null })
    .where(sql`starts_with(${settings.defaultModel}, ${`${providerId}/`})`)
    .returning({ id: settings.id });
  return cleared.length > 0;
}
