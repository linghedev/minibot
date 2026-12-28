/** 侧栏和列表共用按成员区分的审批缓存。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { CreateApproval, DecideApproval } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 事件按前缀作废，登录时只读当前成员的数据。 */
export const approvalQueries = {
  all: () => ["approvals"] as const,
  list: (member: string) =>
    queryOptions({
      queryKey: [...approvalQueries.all(), member],
      enabled: !!member,
      queryFn: ({ signal }) => api("GET /api/approvals", { signal, cache: "no-store" }),
    }),
};

/** 写入后主动刷新，另一方由站内事件通知。 */
export function useApprovalActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: approvalQueries.all() });
  const create = useMutation({
    mutationFn: (body: CreateApproval) => api("POST /api/approvals", { body }),
    onSuccess: refresh,
  });
  const decide = useMutation({
    mutationFn: ({ id, body }: { id: string; body: DecideApproval }) =>
      api("POST /api/approvals/:id/decision", { params: { id }, body }),
    onSettled: refresh,
  });
  return { create: create.mutateAsync, decide: decide.mutateAsync };
}
