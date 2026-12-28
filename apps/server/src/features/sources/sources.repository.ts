/** 读取 Bot 当前的飞书接入，保存例行检查的去重状态。查外部数据时不占用事务或任务行锁。 */
import { randomUUID } from "node:crypto";
import type { WatchRule } from "@minibot/protocol";
import { and, eq, isNotNull } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { imApps, routines, sourceWatchStates as states } from "#core/db/schema/index.ts";

function connectedFeishu(botId: string) {
  return and(eq(imApps.botId, botId), eq(imApps.platform, "feishu"), isNotNull(imApps.credentials));
}

/** 飞书应用的凭证只交给发起开放平台请求的模块。 */
export async function feishuApp(db: Executor, botId: string) {
  const [app] = await db
    .select({ id: imApps.id, version: imApps.version, credentials: imApps.credentials })
    .from(imApps)
    .where(connectedFeishu(botId));
  return app;
}

type Binding = { id: string; version: string } | null;

async function feishuBinding(db: Executor, botId: string): Promise<Binding> {
  const [current] = await db
    .select({ id: imApps.id, version: imApps.version })
    .from(imApps)
    .where(connectedFeishu(botId))
    .for("share");
  return current ?? null;
}

/** 复核接入并锁到事务提交。读取时未接入的失败提醒，也要在重新接入后作废。 */
export async function sameFeishuBinding(db: Executor, botId: string, binding: Binding) {
  const current = await feishuBinding(db, botId);
  return current?.id === binding?.id && current?.version === binding?.version;
}

/** 由调度器传入，检查开始和写回时都与当前启用的定义比较。 */
export type WatchCheck = { id: string; botId: string; revision: number; watch: WatchRule };

/** 只含条件比较所需的摘要、数值或匹配状态。 */
export type WatchSnapshot = NonNullable<typeof states.$inferSelect.snapshot>;

type Claim = { ticket: string; binding: Binding | undefined };

async function currentWatch(db: Executor, input: WatchCheck) {
  const [active] = await db
    .select({ id: routines.id })
    .from(routines)
    .where(
      and(
        eq(routines.id, input.id),
        eq(routines.botId, input.botId),
        eq(routines.revision, input.revision),
        eq(routines.enabled, true),
        eq(routines.watch, input.watch),
      ),
    )
    .for("update");
  return active !== undefined;
}

/** 在短事务中领取编号。定义改版后清空旧基准，未改版时保留上次结果以处理重试和重启。 */
export async function beginCheck(db: Executor, input: WatchCheck) {
  if (!(await currentWatch(db, input))) return;
  const ticket = randomUUID();
  const [previous] = await db
    .select({ revision: states.revision })
    .from(states)
    .where(eq(states.routineId, input.id));
  const changes =
    previous?.revision === input.revision
      ? { ticket }
      : {
          ticket,
          revision: input.revision,
          snapshot: null,
          failed: false,
          baselineAt: null,
          checkedAt: null,
        };
  const [state] = await db
    .insert(states)
    .values({ routineId: input.id, revision: input.revision, ticket })
    .onConflictDoUpdate({ target: states.routineId, set: changes })
    .returning({ snapshot: states.snapshot, baselineAt: states.baselineAt, failed: states.failed });
  if (!state) return;
  // 未能换取令牌时也要知道是哪一次接入失败，领取时只记接入版本。
  const binding = input.watch.source.kind.startsWith("feishu_")
    ? await feishuBinding(db, input.botId)
    : undefined;
  return { ...state, claim: { ticket, binding } };
}

/** 在短事务中复核任务，并拒绝后来开始的检查已取代的结果。没有成功值时只更新失败标记。 */
export async function finishCheck(
  db: Executor,
  input: WatchCheck,
  claim: Claim,
  success?: { snapshot: WatchSnapshot; baselineAt: Date; checkedAt: Date },
) {
  if (!(await currentWatch(db, input))) return false;
  if (claim.binding !== undefined && !(await sameFeishuBinding(db, input.botId, claim.binding)))
    return false;
  // 领取记录和消费编号在同一事务内。回滚可重试，提交后再次领取同一结果会失败。
  const changed = await db
    .update(states)
    .set({ ticket: "", failed: !success, ...success })
    .where(
      and(
        eq(states.routineId, input.id),
        eq(states.ticket, claim.ticket),
        eq(states.revision, input.revision),
      ),
    )
    .returning({ id: states.routineId });
  return changed.length > 0;
}
