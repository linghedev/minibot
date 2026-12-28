/** 技能定义和运行记录的读写。只关联带任务或未执行通知的 Bot 回复，避免成员的引用回复混进结果。 */
import { and, desc, eq, isNotNull, or, sql } from "drizzle-orm";
import type { TeamSkillBody } from "@minibot/protocol/api";
import type { Executor } from "#core/db/client.ts";
import { channels, messages, runs, teamSkills, teamSkillRuns } from "#core/db/schema/index.ts";

/** 示例只补缺失的编号，不覆盖成员已编辑的内容。 */
export async function listSkills(db: Executor, examples: { id: string; body: TeamSkillBody }[]) {
  const rows = await db
    .select()
    .from(teamSkills)
    .orderBy(desc(teamSkills.updatedAt), desc(teamSkills.id));
  const missing = examples.filter((x) => !rows.some((r) => r.id === x.id));
  if (!missing.length) return rows;
  await db.insert(teamSkills).values(missing).onConflictDoNothing();
  return db.select().from(teamSkills).orderBy(desc(teamSkills.updatedAt), desc(teamSkills.id));
}

/** 指定编号时只更新已有技能。 */
export async function saveSkill(db: Executor, body: TeamSkillBody, id?: string) {
  const query = id
    ? db.update(teamSkills).set({ body, updatedAt: new Date() }).where(eq(teamSkills.id, id))
    : db.insert(teamSkills).values({ body });
  const row = (await query.returning())[0];
  return row && { id: row.id };
}

/** 执行时重新读取当前定义和 Bot 自己的对话。 */
export async function target(db: Executor, id: string, botId: string) {
  return (
    await db
      .select({ body: teamSkills.body, chatId: channels.id })
      .from(teamSkills)
      .innerJoin(channels, eq(channels.botId, botId))
      .where(eq(teamSkills.id, id))
  )[0];
}

/** 在请求消息的事务中写入，保留发起人当时的名字。 */
export async function record(tx: Executor, row: typeof teamSkillRuns.$inferInsert) {
  await tx.insert(teamSkillRuns).values(row);
}

/** 回复被删除后保留参数；重试时优先使用最近的回复。 */
export function history(db: Executor) {
  return db
    .select({
      entry: teamSkillRuns,
      messageId: messages.id,
      parts: messages.parts,
      status: runs.status,
      error: runs.error,
    })
    .from(teamSkillRuns)
    .leftJoin(
      messages,
      and(
        eq(messages.authorKind, "bot"),
        eq(messages.authorId, teamSkillRuns.botId),
        sql`${messages.reference}->>'id' = ${teamSkillRuns.id}`,
        or(isNotNull(messages.runId), sql`${messages.parts}->0->>'kind' = 'notice'`),
      ),
    )
    .leftJoin(runs, eq(messages.runId, runs.id))
    .orderBy(desc(teamSkillRuns.createdAt), desc(messages.createdAt));
}
