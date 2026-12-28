/** 只取分工需要的公开字段。分工随成员和 Bot 存储，目录也包含从未填写的人。 */
import type { TeamRole, RoleRecord, RoleHandoff } from "@minibot/protocol/api";
import { desc, eq } from "drizzle-orm";
import { byBytes, type Executor } from "#core/db/client.ts";
import { users, bots, roleHandoffs } from "#core/db/schema/index.ts";

/** 成员在前，同类按名称排序。 */
export async function directory(db: Executor): Promise<TeamRole[]> {
  const list = (t: typeof users | typeof bots) =>
    db.select({ id: t.id, name: t.name, role: t.role }).from(t).orderBy(byBytes(t.name));
  const [members, agents] = await Promise.all([list(users), list(bots)]);
  return [
    ...members.map((row) => ({ ...row, kind: "member" as const })),
    ...agents.map((row) => ({ ...row, kind: "bot" as const })),
  ];
}
/** 对象已经移除时返回空数组。 */
export function saveRole(db: Executor, kind: TeamRole["kind"], id: string, role: RoleRecord) {
  const t = kind === "member" ? users : bots;
  return db.update(t).set({ role }).where(eq(t.id, id)).returning({ id: t.id });
}
/** 最新交接排在前面。 */
export function pending(db: Executor) {
  return db
    .select({
      id: roleHandoffs.id,
      memberId: roleHandoffs.memberId,
      task: roleHandoffs.task,
      sender: roleHandoffs.sender,
    })
    .from(roleHandoffs)
    .orderBy(desc(roleHandoffs.createdAt));
}
/** 由外键检查收件人仍在团队中。 */
export function assign(db: Executor, input: Omit<RoleHandoff, "id">) {
  return db.insert(roleHandoffs).values(input);
}
/** 重复完成同一条待办没有副作用。 */
export function finish(db: Executor, id: string) {
  return db.delete(roleHandoffs).where(eq(roleHandoffs.id, id));
}
