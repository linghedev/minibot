/**
 * 账号的数据库查询：成员（`users`）、登录会话（`sessions`）、邀请链接（`invites`）、重置密码的链接（`password_resets`）。
 * 只有本功能的 `account.service.ts` 调用。随机串和密码在这里都已经是哈希，邮箱已经统一成小写（service 做）。
 */
import type { Availability } from "@minibot/protocol/api";
import { and, asc, count, eq, gt, isNull, lt, ne, sql } from "drizzle-orm";
import type { Executor } from "#core/db/client.ts";
import { invites, passwordResets, sessions, users } from "#core/db/schema/index.ts";

/** 一个成员：`users` 表里给接口看的那几列。 */
export type MemberRow = { id: string; name: string; email: string };

/** `invites` 表的一行。 */
export type InviteRow = typeof invites.$inferSelect;

/** 一条重置链接现在的状态，和它是给哪个成员的。 */
export type ResetRow = {
  usedAt: Date | null;
  revokedAt: Date | null;
  expiresAt: Date;
  member: MemberRow;
};

const memberColumns = { id: users.id, name: users.name, email: users.email };

// `pg_advisory_xact_lock` 的锁号，只用来让「创建第一个账号」一次只进行一个。数值本身没有含义。
const SETUP_LOCK = 20261214;

/**
 * 拿到「创建第一个账号」的锁，到事务结束时释放。要在事务里调用：两个人同时提交时，后一个要等前一个的事务结束，再看到「已经有账号」。
 */
export async function lockSetup(tx: Executor): Promise<void> {
  await tx.execute(sql`select pg_advisory_xact_lock(${SETUP_LOCK})`);
}

/** 有几个成员。 */
export async function countUsers(db: Executor): Promise<number> {
  const [row] = await db.select({ n: count() }).from(users);
  return row?.n ?? 0;
}

/**
 * 插一个成员。
 * @param values `email` 已经统一成小写，`passwordHash` 是 `hashPassword` 的结果
 * @returns 新成员；邮箱已经被注册时是 `undefined`，不抛错（在事务里用时不会让事务失败）
 */
export async function insertUser(
  db: Executor,
  values: { name: string; email: string; passwordHash: string },
): Promise<MemberRow | undefined> {
  const [row] = await db
    .insert(users)
    .values(values)
    .onConflictDoNothing()
    .returning(memberColumns);
  return row;
}

/** 按邮箱（已经统一成小写）找成员，带着密码哈希；没有时是 `undefined`。 */
export async function findUserByEmail(
  db: Executor,
  email: string,
): Promise<(MemberRow & { passwordHash: string }) | undefined> {
  const [row] = await db
    .select({ ...memberColumns, passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.email, email));
  return row;
}

/** 一个成员的密码哈希；没有这个成员时是 `undefined`。 */
export async function findPasswordHash(db: Executor, id: string): Promise<string | undefined> {
  const [row] = await db
    .select({ passwordHash: users.passwordHash })
    .from(users)
    .where(eq(users.id, id));
  return row?.passwordHash;
}

/**
 * 换一个成员的密码哈希。
 * @returns 这个成员；没有这个成员时是 `undefined`
 */
export async function setPasswordHash(
  db: Executor,
  id: string,
  passwordHash: string,
): Promise<MemberRow | undefined> {
  const [row] = await db
    .update(users)
    .set({ passwordHash })
    .where(eq(users.id, id))
    .returning(memberColumns);
  return row;
}

/** 全部成员，按注册的先后（同一时刻按 id）。 */
export async function listUsers(db: Executor) {
  return db
    .select({ ...memberColumns, availability: users.availability })
    .from(users)
    .orderBy(asc(users.createdAt), asc(users.id));
}

/** 手动恢复时一起清除说明和恢复时间。 */
export async function setAvailability(db: Executor, id: string, value: Availability) {
  const [row] = await db
    .update(users)
    .set({ availability: value.status === "available" ? null : value })
    .where(eq(users.id, id))
    .returning({ id: users.id });
  return row;
}

/** 有没有这个成员。 */
export async function userExists(db: Executor, id: string): Promise<boolean> {
  const [row] = await db.select({ id: users.id }).from(users).where(eq(users.id, id));
  return row !== undefined;
}

/**
 * 删掉一个成员。别的表里指向他的行由各自的外键处理：他的登录会话、给他的重置链接级联删除，其余的（他生成的邀请、他建的群聊……）置空。
 * @returns 有没有这个成员
 */
export async function deleteUser(db: Executor, id: string): Promise<boolean> {
  const removed = await db.delete(users).where(eq(users.id, id)).returning({ id: users.id });
  return removed.length > 0;
}

/** 删掉所有成员已经过期的登录会话（`now` 之前）。 */
export async function deleteExpiredSessions(db: Executor, now: Date): Promise<void> {
  await db.delete(sessions).where(lt(sessions.expiresAt, now));
}

/** 插一个登录会话。 */
export async function insertSession(
  db: Executor,
  values: { tokenHash: string; userId: string; expiresAt: Date },
): Promise<void> {
  await db.insert(sessions).values(values);
}

/** 按随机串的哈希找登录会话和它的成员，不管过没过期；没有时是 `undefined`。 */
export async function findSessionByHash(
  db: Executor,
  tokenHash: string,
): Promise<{ member: MemberRow; expiresAt: Date } | undefined> {
  const [row] = await db
    .select({ member: memberColumns, expiresAt: sessions.expiresAt })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(sessions.tokenHash, tokenHash));
  return row;
}

/** 把一个登录会话的过期时间改成 `expiresAt`。 */
export async function extendSession(
  db: Executor,
  tokenHash: string,
  expiresAt: Date,
): Promise<void> {
  await db.update(sessions).set({ expiresAt }).where(eq(sessions.tokenHash, tokenHash));
}

/** 删掉一个登录会话。本来就没有时什么都不做。 */
export async function deleteSession(db: Executor, tokenHash: string): Promise<void> {
  await db.delete(sessions).where(eq(sessions.tokenHash, tokenHash));
}

/**
 * 删掉一个成员的登录会话。
 * @param keep 留下的那一个会话的哈希；不传就全部删掉
 * @returns 被删掉的会话的哈希（也就是它们的标识）
 */
export async function deleteUserSessions(
  db: Executor,
  userId: string,
  keep?: string,
): Promise<string[]> {
  const rows = await db
    .delete(sessions)
    .where(and(eq(sessions.userId, userId), keep ? ne(sessions.tokenHash, keep) : undefined))
    .returning({ id: sessions.tokenHash });
  return rows.map((row) => row.id);
}

/** 插一条邀请。 */
export async function insertInvite(
  db: Executor,
  values: { tokenHash: string; createdBy: string; expiresAt: Date },
): Promise<void> {
  await db.insert(invites).values(values);
}

/** 按随机串的哈希找邀请；没有时是 `undefined`。 */
export async function findInvite(db: Executor, tokenHash: string): Promise<InviteRow | undefined> {
  const [row] = await db.select().from(invites).where(eq(invites.tokenHash, tokenHash));
  return row;
}

/**
 * 占用一条邀请：带着「还没用过、没过期」的条件更新，两个人同时用同一条邀请时只有一个能更新到。
 * @returns 占到了没有
 */
export async function claimInvite(
  db: Executor,
  tokenHash: string,
  usedBy: string,
  now: Date,
): Promise<boolean> {
  const claimed = await db
    .update(invites)
    .set({ usedAt: now, usedBy })
    .where(
      and(eq(invites.tokenHash, tokenHash), isNull(invites.usedAt), gt(invites.expiresAt, now)),
    )
    .returning({ tokenHash: invites.tokenHash });
  return claimed.length > 0;
}

/** 删掉一个成员生成的、还没用过的邀请。 */
export async function deleteUnusedInvitesBy(db: Executor, createdBy: string): Promise<void> {
  await db.delete(invites).where(and(eq(invites.createdBy, createdBy), isNull(invites.usedAt)));
}

// 还能用的重置链接：没用过、没作废、没过期。
const usableReset = (now: Date) =>
  and(
    isNull(passwordResets.usedAt),
    isNull(passwordResets.revokedAt),
    gt(passwordResets.expiresAt, now),
  );

/**
 * 作废一个成员还能用的重置链接（标上 `revoked_at`，不删）。
 * @returns 作废了几条
 */
export async function revokeResets(db: Executor, userId: string, now: Date): Promise<number> {
  const rows = await db
    .update(passwordResets)
    .set({ revokedAt: now })
    .where(and(eq(passwordResets.userId, userId), usableReset(now)))
    .returning({ tokenHash: passwordResets.tokenHash });
  return rows.length;
}

/** 插一条重置链接。`createdBy` 为 `null` 是在 server 上用命令生成的。 */
export async function insertReset(
  db: Executor,
  values: { tokenHash: string; userId: string; createdBy: string | null; expiresAt: Date },
): Promise<void> {
  await db.insert(passwordResets).values(values);
}

/** 按随机串的哈希找重置链接和它的成员；没有时是 `undefined`。 */
export async function findReset(db: Executor, tokenHash: string): Promise<ResetRow | undefined> {
  const [row] = await db
    .select({
      usedAt: passwordResets.usedAt,
      revokedAt: passwordResets.revokedAt,
      expiresAt: passwordResets.expiresAt,
      member: memberColumns,
    })
    .from(passwordResets)
    .innerJoin(users, eq(users.id, passwordResets.userId))
    .where(eq(passwordResets.tokenHash, tokenHash));
  return row;
}

/**
 * 占用一条重置链接：带着「还能用」的条件更新，两个请求同时用同一条时只有一个能占到。
 * @returns 占到时是这条链接给的那个成员的 id，没占到时是 `undefined`
 */
export async function claimReset(
  db: Executor,
  tokenHash: string,
  now: Date,
): Promise<string | undefined> {
  const [claimed] = await db
    .update(passwordResets)
    .set({ usedAt: now })
    .where(and(eq(passwordResets.tokenHash, tokenHash), usableReset(now)))
    .returning({ userId: passwordResets.userId });
  return claimed?.userId;
}

/** 删掉一个成员生成的、还没用过的重置链接。 */
export async function deleteUnusedResetsBy(db: Executor, createdBy: string): Promise<void> {
  await db
    .delete(passwordResets)
    .where(and(eq(passwordResets.createdBy, createdBy), isNull(passwordResets.usedAt)));
}
