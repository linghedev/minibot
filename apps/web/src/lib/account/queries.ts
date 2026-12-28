/**
 * 账号这一类数据的取法和改法：登录状态、登录登出、创建第一个账号、成员、邀请（PRD A-1、D-4），
 * 改密码、重置链接（找回密码）、移除成员。
 * 登录状态放在缓存的 `accountQueries.session()` 下，全站从这里读「现在是谁」。
 */
import type { AccountBody, ChangePasswordBody, LoginBody, SignedIn } from "@minibot/protocol/api";
import { type QueryClient, queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { announceSessionChange } from "./session-notice.ts";

/**
 * 账号这一类数据的查询。`allInvites`、`allResets` 只有键，是每条邀请、每条重置链接的键的前缀；其余的直接交给 `useQuery`。
 */
export const accountQueries = {
  /** 登录状态：还没有账号、没登录、已登录三种。网页打开时先取它。 */
  session: () =>
    queryOptions({
      queryKey: ["session"] as const,
      queryFn: ({ signal }) => api("GET /api/session", { signal, cache: "no-store" }),
    }),
  /** 成员列表。 */
  members: () =>
    queryOptions({ queryKey: ["members"] as const, queryFn: () => api("GET /api/members") }),
  allInvites: () => ["invite"] as const,
  /** 一条邀请是否还能用。邀请页打开时取，不用登录。 */
  invite: (token: string) =>
    queryOptions({
      queryKey: [...accountQueries.allInvites(), token] as const,
      queryFn: () => api("GET /api/invites/:token", { params: { token } }),
    }),
  allResets: () => ["reset"] as const,
  /** 一条重置链接是否还能用、是给谁的。重置页打开时取，不用登录。 */
  reset: (token: string) =>
    queryOptions({
      queryKey: [...accountQueries.allResets(), token] as const,
      queryFn: () => api("GET /api/resets/:token", { params: { token } }),
    }),
};

// 登录成功：先丢掉缓存里要登录才能取的数据（可能是上一个登录的人留下的），再记下现在是谁。
// 登录状态、邀请和重置链接是否有效不用登录就能取，而且这时页面可能正显示着它们，留着。
const PUBLIC_KEYS: unknown[] = [
  accountQueries.session().queryKey[0],
  accountQueries.allInvites()[0],
  accountQueries.allResets()[0],
];

function clearPrivate(client: QueryClient) {
  client.removeQueries({ predicate: (query) => !PUBLIC_KEYS.includes(query.queryKey[0]) });
}

/** 另一个标签页登录或退出时，本页仅重取登录状态。账号变了也要在下个外框读取未读和群名单前清掉旧缓存。 */
export function watchAccountQueries(client: QueryClient) {
  const key = accountQueries.session().queryKey;
  let lastId: string | undefined;
  return client.getQueryCache().subscribe((event) => {
    if (
      event.query.queryKey[0] !== key[0] ||
      event.type !== "updated" ||
      event.action.type !== "success"
    )
      return;
    const session = client.getQueryData(key);
    const id = session?.state === "signedIn" ? session.member.id : undefined;
    if (lastId && lastId !== id) clearPrivate(client);
    lastId = id;
  });
}

function signedIn(client: QueryClient, session: SignedIn) {
  clearPrivate(client);
  client.setQueryData(accountQueries.session().queryKey, session);
  announceSessionChange();
}

/** 邮箱加密码登录。成功后登录状态变成已登录；邮箱或密码不对时失败原因是 server 给的那一句。 */
export function useLogin() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: LoginBody) => api("POST /api/login", { body }),
    onSuccess: (session) => signedIn(client, session),
  });
}

/** 创建第一个账号并登录。 */
export function useSetup() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AccountBody) => api("POST /api/setup", { body }),
    onSuccess: (session) => signedIn(client, session),
  });
}

/** 用邀请注册并登录。 */
export function useAcceptInvite(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: AccountBody) =>
      api("POST /api/invites/:token/accept", { params: { token }, body }),
    onSuccess: (session) => signedIn(client, session),
  });
}

/** 登出。成功后登录状态变成没登录，外层据此显示登录页。 */
export function useLogout() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: () => api("POST /api/logout"),
    onSuccess: () => {
      client.setQueryData(accountQueries.session().queryKey, { state: "signedOut" });
      announceSessionChange();
    },
  });
}

/** 生成一条邀请。链接由调用方用当前地址和返回的 `token` 拼。 */
export function useCreateInvite() {
  return useMutation({ mutationFn: () => api("POST /api/invites") });
}

/** 用重置链接设新密码并登录。和登录一样，成功后先丢掉别人留下的缓存。 */
export function useAcceptReset(token: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (password: string) =>
      api("POST /api/resets/:token/accept", { params: { token }, body: { password } }),
    onSuccess: (session) => signedIn(client, session),
  });
}

/** 改自己的密码。现在的密码不对时失败原因是 server 给的那一句。成功后这个登录会话照常可用，不用改缓存。 */
export function useChangePassword() {
  return useMutation({
    mutationFn: (body: ChangePasswordBody) => api("POST /api/password", { body }),
  });
}

/** 给别的成员生成一条重置链接，参数是成员 id。链接由调用方用当前地址和返回的 `token` 拼。 */
export function useCreateReset() {
  return useMutation({
    mutationFn: (memberId: string) =>
      api("POST /api/members/:id/reset", { params: { id: memberId } }),
  });
}

/** 移除一个成员，参数是成员 id。成功后直接从成员列表里拿掉；别的网页靠 `changed: members` 重取。 */
export function useRemoveMember() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (memberId: string) => api("DELETE /api/members/:id", { params: { id: memberId } }),
    onSuccess: (_, memberId) =>
      client.setQueryData(accountQueries.members().queryKey, (members) =>
        members?.filter((m) => m.id !== memberId),
      ),
  });
}
