/** 登录后为原文和侧栏列表提供同一份标记。进入列表重新读取其他成员的分享。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { ReactNode } from "react";
import { useLocation } from "react-router";
import { MarksContext } from "#components/save-button.tsx";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
/** 缓存按成员隔离，写入完成后刷新列表和原文按钮。 */
export function SavedProvider({ member, children }: { member: string; children: ReactNode }) {
  const client = useQueryClient();
  const queryKey = ["saved", member];
  const active = useLocation().pathname === usePaths().saved;
  const query = useQuery({
    queryKey,
    queryFn: () => api("GET /api/saved"),
    refetchInterval: active ? 15000 : false,
  });
  const refresh = () => client.invalidateQueries({ queryKey });
  return (
    <MarksContext.Provider
      value={{
        member,
        items: query.data ?? [],
        loading: query.isPending,
        error: query.error ? errorText(query.error) : undefined,
        retry: () => void query.refetch(),
        save: async (body) => {
          await api("POST /api/saved", { body });
          await refresh();
        },
        change: async (id, done) => {
          const params = { id };
          if (done === undefined) await api("DELETE /api/saved/:id", { params });
          else await api("PATCH /api/saved/:id", { params, body: { done } });
          await refresh();
        },
      }}
    >
      {children}
    </MarksContext.Provider>
  );
}
