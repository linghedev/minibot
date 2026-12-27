/**
 * 模型接入（PRD M-5、M-6）：列出 pi 支持的 provider 和各自是否已接入、在网页里一步一步接入、退出。任何成员都可以操作。
 * 和 pi 打交道的部分全在 `core/llm/llm.ts`；这里管接入的每一步发给谁、认谁的回答，退出之后清掉默认模型，以及发事件。
 *
 * - 接入的过程不在 HTTP 响应里：发起后立即返回，之后的每一步用 `login` 事件只发给发起它的那个登录会话，
 *   网页的回答（`login.answer`）和取消（`login.cancel`）从 `/ws` 来，只认发起者发来的。
 * - 发起接入时这个登录会话要有在线的 `/ws` 连接，否则 409：没有连接时每一步都没有人收。
 *   它的连接全断了（关了网页、登出），它发起的接入就结束；重连之后要重新发起。
 * - 接入成功只发 `changed: providers`，不替团队选默认模型：首次访问流程里有「选默认模型」这一步（PRD D-4），
 *   一个 provider 有几十个模型，选哪个由用户定。
 * - 退出时，这个 provider 不再是已接入、而默认模型是它的模型，就把默认模型清空并发 `changed: settings`。
 *   选了它的模型的 Bot 不改：那是成员给这个 Bot 定的，重新接入后照旧能用；这期间它的任务会失败，原因里写明是模型没有接入。
 */
import type { Provider, StartLoginBody } from "@minibot/protocol/api";
import type { Db } from "#core/db/client.ts";
import { AppError, type AppErrorKind } from "#core/errors.ts";
import { createLogins, listProviders, type Models } from "#core/llm/llm.ts";
import type { Events } from "#core/ws/events.ts";
import { revokeDestinations } from "#features/devices/operations.repository.ts";
import { clearDefaultModelOf } from "./settings.repository.ts";

// `core/llm/llm.ts` 拒绝发起接入或退出时给的是 HTTP 状态码，这里换成对应的 `AppError` 种类。
const KIND: Record<400 | 404 | 409, AppErrorKind> = {
  400: "invalid",
  404: "not-found",
  409: "conflict",
};

/** 模型接入这一层，见 `createProvidersService`。 */
export type ProvidersService = ReturnType<typeof createProvidersService>;

/**
 * 创建模型接入这一层。一个 server 进程只建一个（`app.ts`）：建的时候接管 `/ws` 上的 `login.answer`、`login.cancel`，
 * 并在登录会话的连接全断了时结束它发起的接入。
 * @param deps `events` 用来发接入的每一步和 `changed` 事件
 */
export function createProvidersService({
  db,
  models,
  events,
  grantsRevoked,
}: {
  db: Db;
  models: Models;
  events: Events;
  grantsRevoked: (ids: readonly string[]) => void;
}) {
  const logins = createLogins(models, {
    send: ({ sessionId, loginId, providerId }, step) =>
      events.publishTo(sessionId, { type: "login", loginId, providerId, step }),
    connected: () => events.publish({ type: "changed", resource: "providers" }),
  });
  events.handle("login.answer", (m, from) => logins.answer(from.sessionId, m.loginId, m.value));
  events.handle("login.cancel", (m, from) => logins.cancel(from.sessionId, m.loginId));
  events.onSessionGone((sessionId) => logins.dropSession(sessionId));

  return {
    /** pi 支持的全部 provider 和各自是否已接入，已接入的排在前面。 */
    list: (): Promise<Provider[]> => listProviders(models),

    /**
     * 发起一次接入，立即返回；之后的每一步经 `/ws` 发给 `sessionId` 这个登录会话。
     * @param sessionId 发起的登录会话的标识
     * @throws 这个登录会话没有在线的 `/ws` 连接、这个 provider 不能在网页里接入、`loginId` 被别的接入用过或已经结束时 `conflict`；
     *   没有这个 provider 时 `not-found`；它不支持指定的接入方式时 `invalid`
     */
    startLogin(sessionId: string | undefined, providerId: string, body: StartLoginBody): void {
      if (!sessionId || !events.connected(sessionId))
        throw new AppError("conflict", "网页和 server 的实时连接还没有连上，稍后再试");
      const started = logins.start(sessionId, providerId, body);
      if (!started.ok) throw new AppError(KIND[started.status], started.reason);
    },

    /**
     * 退出一个 provider：删掉 server 上存的凭证。之后它不再是已接入、而默认模型是它的模型时清空默认模型，发 `changed: settings`；
     * 最后发 `changed: providers`。
     * @throws 没有这个 provider 时 `not-found`；它还没有接入、或者凭证不是存在 server 上的（不能在网页里退出）时 `conflict`
     */
    async logout(providerId: string): Promise<void> {
      const result = await logins.logout(providerId);
      if (!result.ok) throw new AppError(KIND[result.status], result.reason);
      if (!result.connected) grantsRevoked(await revokeDestinations(db, { provider: providerId }));
      if (!result.connected && (await clearDefaultModelOf(db, providerId)))
        events.publish({ type: "changed", resource: "settings" });
      events.publish({ type: "changed", resource: "providers" });
    },
  };
}
