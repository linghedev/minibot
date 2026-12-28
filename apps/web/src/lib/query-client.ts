/**
 * 全站共用的请求缓存（TanStack Query 的 `QueryClient`）怎么配：什么样的失败值得重试，以及任何接口返回 401 时回到登录页。
 */
import type { SessionState } from "@minibot/protocol/api";
import { MutationCache, QueryCache, QueryClient } from "@tanstack/react-query";
import { ApiFailure, isUnauthorized } from "./errors.ts";
import { accountQueries, watchAccountQueries } from "#lib/account/queries.ts";

/**
 * 建请求缓存。
 * - 只重试没发到 server 的请求（断网、server 正在重启），最多两次；server 明确拒绝的（4xx、5xx）再试也一样，直接显示原因。
 * - 任何请求返回 401 而网页以为自己登录着：登录失效了，把登录状态改成没登录，外层据此显示登录页。
 *   登录页上密码不对也是 401，那时本来就没登录，不受影响。
 */
export function createQueryClient(): QueryClient {
  const onError = (error: unknown) => {
    if (!isUnauthorized(error)) return;
    client.setQueryData<SessionState>(accountQueries.session().queryKey, (session) =>
      session?.state === "signedIn" ? { state: "signedOut" } : session,
    );
  };
  const client = new QueryClient({
    queryCache: new QueryCache({ onError }),
    mutationCache: new MutationCache({ onError }),
    defaultOptions: {
      queries: {
        retry: (failures, error) =>
          failures < 2 && !(error instanceof ApiFailure && error.status !== 0),
        // 数据由 `/ws` 的事件保持最新，这里只是不让来回切页面时每次都重新请求。
        staleTime: 10_000,
      },
    },
  });
  watchAccountQueries(client);
  return client;
}
