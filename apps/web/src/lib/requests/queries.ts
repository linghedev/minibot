/** 团队共用一份需求列表，筛选在页面内完成。 */
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import type { CreateRequest, UpdateRequest } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 同时供页面和变更通知使用。 */
export const requestList = queryOptions({
  queryKey: ["requests"],
  queryFn: () => api("GET /api/requests"),
});

/** 等待列表刷新后关闭表单。 */
export function useRequestActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: requestList.queryKey });
  return {
    create: async (body: CreateRequest) => {
      await api("POST /api/requests", { body });
      await refresh();
    },
    update: async (id: string, body: UpdateRequest) => {
      await api("PATCH /api/requests/:id", { params: { id }, body });
      await refresh();
    },
  };
}
