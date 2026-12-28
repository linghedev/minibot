/** 项目资源只取清单和摘要。变更归属时连同旧项目一起匹配，避免并发移动覆盖。 */
import { and, desc, eq, isNull, isNotNull, sql, ne } from "drizzle-orm";
import type { NewProject, ProjectItem } from "@minibot/protocol/api";
import { type Executor, pgErrorCode } from "#core/db/client.ts";
import {
  projects,
  projectMembers,
  projectNotes,
  channels,
  documents,
  deliverables,
  files,
  bots,
  runs,
  messages,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

const fields = {
  id: projects.id,
  name: projects.name,
  color: projects.color,
  archived: projects.archived,
};
/** 只列出已加入的项目。 */
export async function listProjects(db: Executor, userId: string) {
  return db
    .select(fields)
    .from(projects)
    .innerJoin(projectMembers, eq(projects.id, projectMembers.projectId))
    .where(eq(projectMembers.userId, userId))
    .orderBy(desc(projects.createdAt));
}
/** 在修改事务中锁住项目，归档与写入互斥。 */
export async function memberProject(db: Executor, userId: string, id: string, lock: boolean) {
  const query = db
    .select(fields)
    .from(projects)
    .innerJoin(projectMembers, eq(projects.id, projectMembers.projectId))
    .where(and(eq(projectMembers.userId, userId), eq(projects.id, id)));
  return (await (lock ? query.for("update") : query))[0];
}
/** 在创建者加入的同一事务里调用。 */
export async function insertProject(db: Executor, input: NewProject) {
  return (await db.insert(projects).values(input).returning(fields))[0]!;
}
/** 重复邀请不新增记录。 */
export async function joinProject(db: Executor, projectId: string, userId: string) {
  await db
    .insert(projectMembers)
    .values({ projectId, userId })
    .onConflictDoNothing()
    .catch((error: unknown) => {
      if (pgErrorCode(error) === "23503") throw new AppError("not-found", "没有这个团队成员");
      throw error;
    });
}
/** 归档后保留原始内容。 */
export async function archiveProject(db: Executor, id: string, archived: boolean) {
  await db.update(projects).set({ archived }).where(eq(projects.id, id));
}
/** 取成员编号供网页从团队名单中匹配姓名。 */
export async function members(db: Executor, id: string) {
  return db
    .select({ id: projectMembers.userId })
    .from(projectMembers)
    .where(eq(projectMembers.projectId, id));
}
/** 传空值时只列出可添加的团队资源。 */
export async function resources(db: Executor, id: string | null) {
  const match = (
    column: typeof channels.projectId | typeof documents.projectId | typeof deliverables.projectId,
  ) => (id === null ? isNull(column) : eq(column, id));
  const chats = await db
    .select({
      id: channels.id,
      title: sql<string>`coalesce(${channels.name},${bots.name})`,
      botId: channels.botId,
      running: sql<boolean>`exists(select 1 from ${runs} where ${runs.channelId}=${channels.id} and ${runs.status}='running')`,
    })
    .from(channels)
    .leftJoin(bots, eq(bots.id, channels.botId))
    .where(match(channels.projectId))
    .orderBy(desc(channels.createdAt));
  const docs = await db
    .select({
      id: documents.id,
      title: sql<string>`${documents.manifest}->>'title'`,
      summary: sql<string>`coalesce(${documents.manifest}->>'summary','')`,
    })
    .from(documents)
    .where(
      and(
        match(documents.projectId),
        isNull(documents.trashedAt),
        isNotNull(documents.deliveredAt),
      ),
    )
    .orderBy(desc(documents.updatedAt));
  const artifacts = await db
    .select({ id: deliverables.id, title: files.name, fileId: files.id, note: deliverables.note })
    .from(deliverables)
    .innerJoin(files, eq(files.id, deliverables.fileId))
    .where(match(deliverables.projectId))
    .orderBy(desc(deliverables.createdAt));
  return { chats, docs, artifacts };
}
/** 决策和待办按记录时间倒序。 */
export async function notes(db: Executor, id: string) {
  return db
    .select()
    .from(projectNotes)
    .where(eq(projectNotes.projectId, id))
    .orderBy(desc(projectNotes.createdAt));
}
/** 只允许在当前项目勾选待办。 */
export async function finish(db: Executor, projectId: string, id: string, done: boolean) {
  return db
    .update(projectNotes)
    .set({ done })
    .where(
      and(
        eq(projectNotes.id, id),
        eq(projectNotes.projectId, projectId),
        eq(projectNotes.kind, "todo"),
      ),
    )
    .returning({ id: projectNotes.id });
}
/** 新建记录默认未完成。 */
export async function addNote(
  db: Executor,
  projectId: string,
  kind: "todo" | "decision",
  title: string,
) {
  await db.insert(projectNotes).values({ projectId, kind, title });
}
/** 返回空数组表示归属已变化或原件已删除。 */
export async function transfer(
  db: Executor,
  kind: ProjectItem["kind"],
  id: string,
  from: string | null,
  to: string | null,
) {
  if (kind === "todo" || kind === "decision") {
    if (!to || !from) return [];
    return db
      .update(projectNotes)
      .set({ projectId: to })
      .where(
        and(eq(projectNotes.id, id), eq(projectNotes.kind, kind), eq(projectNotes.projectId, from)),
      )
      .returning({ id: projectNotes.id });
  }
  const table = kind === "chat" ? channels : kind === "doc" ? documents : deliverables;
  return db
    .update(table)
    .set({ projectId: to })
    .where(
      and(
        eq(table.id, id),
        from ? eq(table.projectId, from) : isNull(table.projectId),
        kind === "doc"
          ? and(isNull(documents.trashedAt), isNotNull(documents.deliveredAt))
          : undefined,
      ),
    )
    .returning({ id: table.id });
}
/** 已归档的项目不再给新任务提供背景。 */
export async function chatProject(db: Executor, chatId: string) {
  return (
    await db
      .select(fields)
      .from(channels)
      .innerJoin(projects, eq(channels.projectId, projects.id))
      .where(and(eq(channels.id, chatId), eq(projects.archived, false)))
  )[0];
}
/** 只取其他对话最近的文字，不带工具调用和附件。 */
export async function excerpts(db: Executor, id: string, chatId: string) {
  const body = sql<string>`left(jsonb_path_query_first(${messages.parts}, '$[*] ? (@.kind == "text").text') #>> '{}', 350)`;
  return db
    .select({ body })
    .from(messages)
    .innerJoin(channels, eq(channels.id, messages.channelId))
    .where(and(eq(channels.projectId, id), ne(channels.id, chatId), isNotNull(body)))
    .orderBy(desc(messages.createdAt))
    .limit(6);
}
