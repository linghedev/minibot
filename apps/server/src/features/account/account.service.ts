/**
 * 账号的业务规则（PRD A-1、A-2、D-4 的第一步）：登录会话、创建第一个账号、登录登出、邀请注册、成员的列出和移除、
 * 改密码、重置密码的链接。请求体的写法已经由 routes 用 `@minibot/protocol/api` 里的 schema 校验过；这里判断要查库才知道的事，
 * 开事务，往网页发事件、断开 `/ws`。cookie 的读写在 routes（`core/http/cookie.ts`），这里只认 cookie 里的随机串。
 *
 * - 登录会话是一个随机串：原文只在 cookie 里，数据库存它的 SHA-256（`passwords.ts`）。有效期 30 天（`SESSION_TTL`），
 *   剩下不到一半时用到它就续满，所以经常用的人不会被登出，放着不用 30 天后失效。开新会话时顺手删掉所有成员已经过期的会话。
 * - 邮箱统一成去掉首尾空白的小写再存和查，所以登录时不区分大小写。
 * - 邀请链接 7 天内有效，只能注册一个账号。重置链接（找回密码）24 小时内有效，只能用一次；给同一个成员再生成一条时，
 *   之前没用过的标成作废，不删：打开旧链接时能说清楚它为什么不能用。两种链接的随机串都只在生成时返回一次，数据库里存哈希。
 * - 所有成员权限相同（PRD A-2），没有角色：任何成员都能移除别人、给别人生成重置链接，只是不能对自己做
 *   （最后一个人把自己移除，团队就没人能登录了）。产品不发邮件，重置链接由生成它的成员自己转交；
 *   谁都登不上时在 server 上执行 `minibot reset-password`（`cli/reset-password.ts`，也用这里）。
 * - 改密码、重置密码、被移除时，这个成员的登录会话失效（改自己的密码时留下当前这个），已经连着的 `/ws` 断开
 *   （`events.closeSession`），网页收到断开后重新取登录状态，回到登录页。
 * - 建好第一个账号后顺带检查要不要建主机 Bot（`features/bots/host-bot.service.ts`）：主机 runner 这时一般已经连上了。
 */
import type {
  Availability,
  AccountBody,
  ChangePasswordBody,
  Invite,
  InviteStatus,
  LoginBody,
  Member,
  PasswordReset,
  ResetPasswordBody,
  ResetStatus,
  SessionState,
} from "@minibot/protocol/api";
import type { Db, Executor } from "#core/db/client.ts";
import { AppError } from "#core/errors.ts";
import { SESSION_COOKIE, SESSION_TTL } from "#core/http/cookie.ts";
import type { Events } from "#core/ws/events.ts";
import type { HostBotService } from "#features/bots/host-bot.service.ts";
import {
  presentInviteStatus,
  presentLink,
  presentMember,
  presentResetStatus,
} from "./account.presenter.ts";
import {
  claimInvite,
  claimReset,
  countUsers,
  deleteExpiredSessions,
  deleteSession,
  deleteUnusedInvitesBy,
  deleteUnusedResetsBy,
  deleteUser,
  deleteUserSessions,
  extendSession,
  findInvite,
  findPasswordHash,
  findReset,
  findSessionByHash,
  findUserByEmail,
  insertInvite,
  insertReset,
  insertSession,
  insertUser,
  setAvailability,
  listUsers,
  lockSetup,
  revokeResets,
  setPasswordHash,
  userExists,
} from "./account.repository.ts";
import { disarmResetAccount } from "#features/devices/identity.repository.ts";
import { hashPassword, hashToken, newToken, verifyPassword } from "./passwords.ts";

/** 邀请链接的有效期，毫秒。 */
const INVITE_TTL = 7 * 24 * 3600_000;

/** 重置链接的有效期，毫秒。 */
export const RESET_TTL = 24 * 3600_000;

const normalizeEmail = (email: string): string => email.trim().toLowerCase();

// 从 Cookie 请求头里取出会话的随机串。随机串只含不需要转义的字符，不用解码。
function tokenFrom(cookieHeader: string | undefined): string | undefined {
  const prefix = `${SESSION_COOKIE}=`;
  const pair = cookieHeader?.split(/;\s*/).find((p) => p.startsWith(prefix));
  return pair?.slice(prefix.length) || undefined;
}

// 建一个账号：邮箱统一成小写，密码存哈希。邮箱已经被注册时返回 `undefined`，不抛错（在事务里用时不会让事务失败）。
async function insertMember(tx: Executor, account: AccountBody): Promise<Member | undefined> {
  const row = await insertUser(tx, {
    name: account.name,
    email: normalizeEmail(account.email),
    passwordHash: await hashPassword(account.password),
  });
  return row && presentMember(row);
}

/**
 * 一个有效的登录会话。`id` 是它的标识（cookie 里随机串的哈希，可以放心留在内存里和日志里），`/ws` 用它区分连接属于哪个登录会话；
 * `token` 是随机串原文；`renewed` 为真表示这次把有效期续满了，调用方应该把 cookie 也重新写一次。
 */
export type Session = { id: string; member: Member; token: string; renewed: boolean };

/** 账号这一层要用的东西。 */
export type AccountServiceDeps = {
  db: Db;
  /** 往网页发 `changed: members`，断开登录会话失效了的 `/ws`。 */
  events: Events;
  /** 建好第一个账号后检查要不要建主机 Bot。 */
  hostBot: HostBotService;
  /** 删除成员或通过重置链接更换账号凭证后，立即使设备连接与未决审批失效。 */
  removed?: (memberId: string) => void;
};

/** 账号这一层，见 `createAccountService`。 */
export type AccountService = ReturnType<typeof createAccountService>;

/** 创建账号这一层。server 进程里只建一个（`app.ts`）；`minibot reset-password` 命令自己建一个，只用重置链接的部分。 */
export function createAccountService(deps: AccountServiceDeps) {
  const { db, events, hostBot } = deps;

  const closeSessions = (ids: string[]) => {
    for (const id of ids) events.closeSession(id);
  };

  async function inviteStatus(token: string): Promise<InviteStatus> {
    return presentInviteStatus(await findInvite(db, hashToken(token)), Date.now());
  }

  async function resetStatus(token: string): Promise<ResetStatus> {
    return presentResetStatus(await findReset(db, hashToken(token)), Date.now());
  }

  return {
    /**
     * 按请求带来的 cookie 找登录会话，剩下的有效期不到一半时续满。HTTP 接口和 `/ws` 握手都用它（`app.ts`）。
     * @param cookieHeader 请求头 `Cookie` 的原文
     * @returns 没带 cookie、会话不存在（已登出）或已过期时返回 `undefined`
     */
    async findSession(cookieHeader: string | undefined): Promise<Session | undefined> {
      const token = tokenFrom(cookieHeader);
      if (!token) return undefined;
      const tokenHash = hashToken(token);
      const row = await findSessionByHash(db, tokenHash);
      const now = Date.now();
      if (!row || row.expiresAt.getTime() <= now) return undefined;
      const renewed = row.expiresAt.getTime() - now < SESSION_TTL / 2;
      if (renewed) await extendSession(db, tokenHash, new Date(now + SESSION_TTL));
      return { id: tokenHash, member: presentMember(row.member), token, renewed };
    },

    /**
     * 给成员开一个登录会话，顺手删掉所有成员已经过期的会话。
     * @returns 要写进 cookie 的随机串。数据库里只有它的哈希，丢了就找不回来
     */
    async openSession(memberId: string): Promise<string> {
      const now = Date.now();
      await deleteExpiredSessions(db, new Date(now));
      const token = newToken();
      await insertSession(db, {
        tokenHash: hashToken(token),
        userId: memberId,
        expiresAt: new Date(now + SESSION_TTL),
      });
      return token;
    },

    /**
     * 现在的登录状态。
     * @param member 这次请求的登录会话是哪个成员的，没登录时是 `undefined`
     */
    async state(member: Member | undefined): Promise<SessionState> {
      if (member) return { state: "signedIn", member };
      return { state: (await countUsers(db)) > 0 ? "signedOut" : "setup" };
    },

    /**
     * 建一个账号，不登录、不发事件。
     * @returns 新成员；邮箱已经被注册时返回 `undefined`，不抛错
     */
    createMember: (account: AccountBody): Promise<Member | undefined> => insertMember(db, account),

    /**
     * 创建第一个账号（PRD D-4），之后检查要不要建主机 Bot（这一步出错只打印：账号已经建好了，下次主机 runner 连上时还会再试）。
     * 两个人同时提交时，后一个等前一个的事务结束，再看到「已经有账号」。
     * @returns 新成员，调用方接着给他开登录会话
     * @throws 已经有账号时 `conflict`
     */
    async setup(body: AccountBody): Promise<Member> {
      const member = await db.transaction(async (tx) => {
        await lockSetup(tx);
        if ((await countUsers(tx)) > 0) throw new AppError("conflict", "已经有账号了，请直接登录");
        return insertMember(tx, body);
      });
      if (!member) throw new AppError("conflict", "已经有账号了，请直接登录");
      // 建了时它自己发 `changed`。
      await hostBot.ensure().catch((error: unknown) => {
        console.error("建主机 Bot 失败：", error);
      });
      return member;
    },

    /**
     * 按邮箱和密码认出成员。
     * @returns 这个成员，调用方接着给他开登录会话
     * @throws 邮箱没注册或密码不对时 `unauthenticated`，不区分是哪一种
     */
    async login(body: LoginBody): Promise<Member> {
      const row = await findUserByEmail(db, normalizeEmail(body.email));
      if (!row || !(await verifyPassword(body.password, row.passwordHash)))
        throw new AppError("unauthenticated", "邮箱或密码不对");
      return presentMember(row);
    },

    /**
     * 登出：让请求带来的那个登录会话失效，断开它的 `/ws`。没带 cookie、会话本来就不存在时什么都不做。
     * @param sessionId 这次请求的登录会话的标识（`Session.id`），没登录时是 `undefined`
     */
    async logout(cookieHeader: string | undefined, sessionId: string | undefined): Promise<void> {
      const token = tokenFrom(cookieHeader);
      if (token) await deleteSession(db, hashToken(token));
      if (sessionId) events.closeSession(sessionId);
    },

    /**
     * 生成一条邀请，7 天内有效。
     * @param createdBy 生成它的成员
     */
    async createInvite(createdBy: string): Promise<Invite> {
      const token = newToken();
      const expiresAt = new Date(Date.now() + INVITE_TTL);
      await insertInvite(db, { tokenHash: hashToken(token), createdBy, expiresAt });
      return presentLink(token, expiresAt);
    },

    /** 一条邀请现在能不能用，不能用时带着原因。 */
    inviteStatus,

    /**
     * 用邀请注册：建账号和占用这条邀请在一个事务里，成功后发 `changed: members`。
     * @returns 新成员，调用方接着给他开登录会话
     * @throws 邀请不能用、刚刚被别人用掉时 `gone`；邮箱已经注册过时 `conflict`，这时邀请没有被占用，换个邮箱还能再用
     */
    async acceptInvite(token: string, body: AccountBody): Promise<Member> {
      const status = await inviteStatus(token);
      if (!status.valid) throw new AppError("gone", status.reason);
      const member = await db.transaction(async (tx) => {
        const created = await insertMember(tx, body);
        // 抛错会回滚事务：邮箱重复时邀请没有被占用。
        if (!created) throw new AppError("conflict", "这个邮箱已经注册过了，请直接登录");
        // 两个人同时用同一条邀请时只有一个能占到，另一个的账号随事务回滚。
        if (!(await claimInvite(tx, hashToken(token), created.id, new Date())))
          throw new AppError("gone", "这条邀请刚刚被别人用掉了");
        return created;
      });
      events.publish({ type: "changed", resource: "members" });
      return member;
    },

    /** 全部成员，按注册的先后。 */
    async listMembers(): Promise<Member[]> {
      const rows = await listUsers(db);
      const now = Date.now();
      return rows.map(({ availability, ...member }) =>
        availability && (availability.until === undefined || availability.until > now)
          ? { ...member, availability }
          : member,
      );
    },
    /** 只更新当前登录成员，写入成功后让团队重新读取列表。 */
    async updateAvailability(id: string, value: Availability) {
      if (!(await setAvailability(db, id, value))) throw new AppError("not-found", "没有这个成员");
      events.publish({ type: "changed", resource: "members" });
    },

    /**
     * 移除一个成员。在一个事务里删掉他的登录会话，删掉他生成的、还没用过的邀请和重置链接（离开的人手里不该还留着能进来的链接），
     * 再删账号；他在对话里说过的话留着，网页按查不到的成员显示。提交后断开他的 `/ws`，发 `changed: members`。
     * @param by 发起的成员
     * @throws 移除自己时 `conflict`；没有这个成员时 `not-found`，这时什么都没删
     */
    async removeMember(id: string, by: string): Promise<void> {
      if (id === by)
        throw new AppError("conflict", "不能移除自己。要离开团队，请让别的成员来移除你");
      const ended = await db.transaction(async (tx) => {
        const sessionIds = await deleteUserSessions(tx, id);
        await deleteUnusedInvitesBy(tx, id);
        await deleteUnusedResetsBy(tx, id);
        if (!(await deleteUser(tx, id))) throw new AppError("not-found", "没有这个成员");
        return sessionIds;
      });
      closeSessions(ended);
      deps.removed?.(id);
      events.publish({ type: "changed", resource: "members" });
    },

    /**
     * 改自己的密码：换掉密码、作废别人为他生成的重置链接、让他别的登录会话失效，在一个事务里做完；之后断开那些会话的 `/ws`。
     * @param keep 留下的登录会话（发起这次修改的那个）的标识
     * @throws 现在的密码不对时 `invalid`，这时什么都没改
     */
    async changePassword(
      memberId: string,
      body: ChangePasswordBody,
      keep: string | undefined,
    ): Promise<void> {
      const stored = await findPasswordHash(db, memberId);
      if (stored === undefined || !(await verifyPassword(body.current, stored)))
        throw new AppError("invalid", "现在的密码不对，请重新输入");
      const passwordHash = await hashPassword(body.password);
      const ended = await db.transaction(async (tx) => {
        await setPasswordHash(tx, memberId, passwordHash);
        // 别人为他生成的重置链接也作废：他已经记得密码了，留着的链接只会让拿到它的人能改他的密码。
        await revokeResets(tx, memberId, new Date());
        return deleteUserSessions(tx, memberId, keep);
      });
      closeSessions(ended);
    },

    /**
     * 给一个成员生成一条重置链接，24 小时内有效，同时作废他之前还没用过的。
     * @param createdBy 生成它的成员；在 server 上用命令生成时是 `null`
     * @throws 给自己生成时 `conflict`；没有这个成员时 `not-found`
     */
    async createReset(memberId: string, createdBy: string | null): Promise<PasswordReset> {
      if (memberId === createdBy)
        throw new AppError("conflict", "不能给自己生成重置链接，改自己的密码请用「修改密码」");
      if (!(await userExists(db, memberId))) throw new AppError("not-found", "没有这个成员");
      const token = newToken();
      const expiresAt = new Date(Date.now() + RESET_TTL);
      await db.transaction(async (tx) => {
        await revokeResets(tx, memberId, new Date());
        await insertReset(tx, {
          tokenHash: hashToken(token),
          userId: memberId,
          createdBy,
          expiresAt,
        });
      });
      return presentLink(token, expiresAt);
    },

    /** 一条重置链接现在能不能用，能用时带着是给哪个成员的，不能用时带着原因。 */
    resetStatus,

    /**
     * 用重置链接设新密码：占用这条链接、改密码、让这个成员原有的登录会话全部失效，在一个事务里做完；之后断开那些会话的 `/ws`。
     * 两个请求同时用同一条链接时，带着「还能用」的条件更新，只有一个能占到。
     * @returns 这个成员，调用方接着给他开登录会话
     * @throws 链接不能用时 `gone`，原因写明是哪一种；刚刚被别的请求用掉时也是
     */
    async acceptReset(token: string, body: ResetPasswordBody): Promise<Member> {
      const passwordHash = await hashPassword(body.password);
      const result = await db.transaction(async (tx) => {
        const userId = await claimReset(tx, hashToken(token), new Date());
        if (userId === undefined) return undefined;
        const member = await setPasswordHash(tx, userId, passwordHash);
        if (!member) return undefined;
        await disarmResetAccount(tx, member.id);
        return { member: presentMember(member), ended: await deleteUserSessions(tx, member.id) };
      });
      if (!result) {
        const status = await resetStatus(token);
        throw new AppError("gone", status.valid ? "这条重置链接刚刚被用掉了" : status.reason);
      }
      closeSessions(result.ended);
      deps.removed?.(result.member.id);
      return result.member;
    },

    /**
     * 按邮箱找成员，不区分大小写和首尾空白。`minibot reset-password` 用它。
     * @returns 没有这个邮箱的成员时是 `undefined`
     */
    async memberByEmail(email: string): Promise<Member | undefined> {
      const row = await findUserByEmail(db, normalizeEmail(email));
      return row && presentMember(row);
    },
  };
}
