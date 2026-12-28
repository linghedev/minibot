/** 个人催办按成员隔离缓存，写入后立即刷新当前账号。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateNudgeBody } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 推送只作废催办前缀。 */
export const nudgeQueries = {
  all: () => ["nudges"] as const,
  list: (memberId: string) =>
    queryOptions({
      queryKey: [...nudgeQueries.all(), memberId],
      queryFn: ({ signal }) => api("GET /api/nudges", { signal, cache: "no-store" }),
    }),
};

/** 发起、处理和取消共用同一个个人列表。 */
export function useNudgeChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: CreateNudgeBody | { id: string; action: "handle" | "cancel" }) => {
      if (!("action" in change)) return api("POST /api/nudges", { body: change });
      const params = { id: change.id };
      return change.action === "handle"
        ? api("POST /api/nudges/:id/handle", { params })
        : api("DELETE /api/nudges/:id", { params });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: nudgeQueries.all() }),
  });
}
