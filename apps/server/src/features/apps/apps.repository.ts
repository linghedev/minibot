/**
 * 应用目录与持久版本的查询。大字段只在发布、读源码、打开应用时按版本取，
 * 列表查询不拉取项目源码。业务数据库不使用 miniBot 的 PostgreSQL 连接。
 */
import { and, desc, eq, gt, inArray, isNotNull, or } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { pgErrorCode } from "#core/db/client.ts";
import {
  appPins,
  appReleases,
  appEvents,
  hostedApps,
  bots,
  runs,
  sessions,
  settings,
  users,
} from "#core/db/schema/index.ts";
import { AppError } from "#core/errors.ts";

/** 目录中的一行，包括未发布或已停用的应用。 */
export type AppRow = typeof hostedApps.$inferSelect;

/** 只认对应 Bot 正在执行的、来源明确的成员任务。成员被移除后不再授予操作权限。 */
export async function taskMember(db: Executor, jobId: string, botId: string) {
  const [run] = await db
    .select({ origin: runs.origin })
    .from(runs)
    .where(and(eq(runs.id, jobId), eq(runs.botId, botId), eq(runs.status, "running")));
  if (run?.origin?.kind !== "member") return;
  const [member] = await db
    .select({ id: users.id, name: users.name })
    .from(users)
    .where(eq(users.id, run.origin.memberId));
  return member;
}

/** 使用已签发的会话摘要校验应用域的短期授权。登出和删除成员会使授权失效。 */
export async function sessionActor(db: Executor, sessionId: string) {
  const [member] = await db
    .select({ id: users.id, name: users.name })
    .from(sessions)
    .innerJoin(users, eq(sessions.userId, users.id))
    .where(and(eq(sessions.tokenHash, sessionId), gt(sessions.expiresAt, new Date())));
  return member;
}

/** 检查名单里的成员和 Bot 仍存在，不接收任意外部标识。 */
export async function checkIdentities(db: Executor, members: string[], botIds: string[]) {
  if (
    members.length &&
    (await db.select({ id: users.id }).from(users).where(inArray(users.id, members))).length !==
      members.length
  )
    throw new AppError("invalid", "请检查是否选择了重复或已移除的成员");
  if (
    botIds.length &&
    (await db.select({ id: bots.id }).from(bots).where(inArray(bots.id, botIds))).length !==
      botIds.length
  )
    throw new AppError("invalid", "请检查是否选择了重复或已删除的 Bot");
}

/** Bot 只提供应用获准使用的角色设定和模型，不读取记忆、工具、设备或聊天历史。 */
export async function botProfile(db: Executor, id: string) {
  const [row] = await db
    .select({ name: bots.name, prompt: bots.prompt, model: bots.model })
    .from(bots)
    .where(eq(bots.id, id));
  return row;
}

/** 设置只变更新应用的缺省底座。 */
export async function chooseBackend(db: Executor, id: string) {
  await db.update(settings).set({ appBackend: id }).where(eq(settings.id, 1));
}

/** 创建时由唯一约束裁定地址冲突，避免同时上传覆盖另一个项目。 */
export async function insertApp(db: Executor, values: typeof hostedApps.$inferInsert) {
  try {
    const [row] = await db.insert(hostedApps).values(values).returning();
    return row!;
  } catch (error) {
    if (pgErrorCode(error) === "23505")
      throw new AppError("conflict", "应用地址已被使用，请换一个");
    throw error;
  }
}

/** 更新资料或指针时用行锁串行检查目标版本。 */
export async function findApp(db: Executor, id: string, lock = false) {
  const query = db.select().from(hostedApps).where(eq(hostedApps.id, id));
  const [row] = await (lock ? query.for("update") : query);
  return row;
}

/** 只按完整标签解析域名，不复用内部路径中的编号。 */
export async function findAppBySlug(db: Executor, slug: string) {
  const [row] = await db.select().from(hostedApps).where(eq(hostedApps.slug, slug));
  return row;
}

/** 管理者可见自己的草稿和停用记录。其余成员的名单权限在 service 再判断。 */
export function listApps(db: Executor, memberId: string) {
  return db
    .select()
    .from(hostedApps)
    .where(
      or(
        eq(hostedApps.ownerId, memberId),
        and(
          isNotNull(hostedApps.ownerId),
          eq(hostedApps.enabled, true),
          isNotNull(hostedApps.activeVersion),
        ),
      ),
    )
    .orderBy(desc(hostedApps.updatedAt), hostedApps.id);
}

/** 先按成员找置顶，再由服务按读正式版的权限过滤。时间相同时用应用标识稳定排序。 */
export function listPins(db: Executor, memberId: string) {
  const { id, name, ownerId, enabled, activeVersion, access, memberIds } = hostedApps;
  return db
    .select({ id, name, ownerId, enabled, activeVersion, access, memberIds })
    .from(appPins)
    .innerJoin(hostedApps, eq(appPins.appId, hostedApps.id))
    .where(eq(appPins.memberId, memberId))
    .orderBy(desc(appPins.createdAt), appPins.appId);
}

/** 同一成员重复置顶不刷新时间，返回是否有改动。 */
export async function setPin(db: Executor, memberId: string, appId: string, pinned: boolean) {
  const key = { appId: appPins.appId };
  const changed = pinned
    ? await db.insert(appPins).values({ memberId, appId }).onConflictDoNothing().returning(key)
    : await db
        .delete(appPins)
        .where(and(eq(appPins.memberId, memberId), eq(appPins.appId, appId)))
        .returning(key);
  return changed.length > 0;
}

/** 禁止改动应用 ID、存储底座和拥有者，确保升级前后的业务数据归属不变。 */
export async function updateApp(
  db: Executor,
  id: string,
  changes: Partial<Omit<AppRow, "id" | "backend" | "ownerId" | "slug" | "createdAt">>,
) {
  await db
    .update(hostedApps)
    .set({ ...changes, updatedAt: new Date() })
    .where(eq(hostedApps.id, id));
}

/** 应用删除时版本和日志由外键级联清除。 */
export async function removeApp(db: Executor, id: string) {
  await db.delete(hostedApps).where(eq(hostedApps.id, id));
}

/** 版本号只增不减，不可覆盖历史产物。 */
export async function insertRelease(db: Executor, release: typeof appReleases.$inferInsert) {
  await db.insert(appReleases).values(release);
}

/** 回退时沿用首次发布的时间。 */
export async function markPublished(db: Executor, id: string, version: number) {
  await db
    .update(appReleases)
    .set({ publishedAt: new Date() })
    .where(and(eq(appReleases.appId, id), eq(appReleases.version, version)));
}

/** 不论以何种入口请求都精确匹配 appId 和版本号。 */
export async function findRelease(db: Executor, id: string, version: number) {
  const [row] = await db
    .select()
    .from(appReleases)
    .where(and(eq(appReleases.appId, id), eq(appReleases.version, version)));
  if (!row) throw new AppError("not-found", "没有这个应用版本");
  return row;
}

/** 业务请求只读取本次要执行的模块和工具清单。 */
export async function runtimeBundle(db: Executor, id: string, version: number) {
  const [row] = await db
    .select({ code: appReleases.code, tools: appReleases.tools })
    .from(appReleases)
    .where(and(eq(appReleases.appId, id), eq(appReleases.version, version)));
  if (!row) throw new AppError("not-found", "没有这个应用版本");
  return row;
}

/** 打开页面时无需从数据库取回源文件和后端模块。 */
export async function frontend(db: Executor, id: string, version: number) {
  const [row] = await db
    .select({ html: appReleases.html })
    .from(appReleases)
    .where(and(eq(appReleases.appId, id), eq(appReleases.version, version)));
  if (!row) throw new AppError("not-found", "没有这个应用版本");
  return row.html;
}

/** 回退只切换代码，数据迁移仍以最后一次发布的文件为准。 */
export async function lastPublishedFiles(db: Executor, id: string) {
  const [row] = await db
    .select({ files: appReleases.files })
    .from(appReleases)
    .where(and(eq(appReleases.appId, id), isNotNull(appReleases.publishedAt)))
    .orderBy(desc(appReleases.version))
    .limit(1);
  return row?.files ?? [];
}

const summaryColumns = {
  version: appReleases.version,
  createdAt: appReleases.createdAt,
  publishedAt: appReleases.publishedAt,
  summary: appReleases.summary,
  tools: appReleases.tools,
};

/** 目录只取正在使用的版本及本人的当前预览，避免按应用遍历所有历史版本。 */
export async function listedVersions(db: Executor, ids: string[], memberId: string) {
  const rows = await db
    .select({ appId: appReleases.appId, ...summaryColumns })
    .from(appReleases)
    .innerJoin(hostedApps, eq(appReleases.appId, hostedApps.id))
    .where(
      and(
        inArray(appReleases.appId, ids),
        or(
          eq(appReleases.version, hostedApps.activeVersion),
          and(eq(hostedApps.ownerId, memberId), eq(appReleases.version, hostedApps.previewVersion)),
        ),
      ),
    )
    .orderBy(desc(appReleases.version));
  const versions = new Map<string, typeof rows>();
  for (const row of rows) {
    const list = versions.get(row.appId);
    if (list) list.push(row);
    else versions.set(row.appId, [row]);
  }
  return versions;
}

/** 详情页向创建者展示全部版本，其余成员只看到当前版本。 */
export function listReleases(db: Executor, id: string, version?: number) {
  return db
    .select(summaryColumns)
    .from(appReleases)
    .where(
      and(
        eq(appReleases.appId, id),
        version === undefined ? undefined : eq(appReleases.version, version),
      ),
    )
    .orderBy(desc(appReleases.version));
}

/** 只保留最近 50 条操作摘要。避免一次故障反复发生时日志无限占用存储。 */
export async function logApp(db: Executor, appId: string, message: string) {
  await db.insert(appEvents).values({ appId, message: message.slice(0, 300) });
  const old = db
    .select({ id: appEvents.id })
    .from(appEvents)
    .where(eq(appEvents.appId, appId))
    .orderBy(desc(appEvents.createdAt), appEvents.id)
    .offset(50);
  await db.delete(appEvents).where(inArray(appEvents.id, old));
}

/** 记录只在创建者打开管理界面时显示。 */
export function listLogs(db: Executor, id: string) {
  return db
    .select({ at: appEvents.createdAt, message: appEvents.message })
    .from(appEvents)
    .where(eq(appEvents.appId, id))
    .orderBy(desc(appEvents.createdAt), appEvents.id)
    .limit(50);
}
