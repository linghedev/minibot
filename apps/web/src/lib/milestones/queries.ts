/** 团队共用一份按目标日排序的列表，写入后即使推送断开也重新读取。 */
import type { MilestoneBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 状态和负责人在网页筛选，不拆分缓存。 */
export const milestoneQueries = {
  list: () =>
    queryOptions({
      queryKey: ["milestones"] as const,
      queryFn: ({ signal }) => api("GET /api/milestones", { signal }),
    }),
};

/** 编辑传入编号，新建省略编号。 */
export function useMilestoneActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: milestoneQueries.list().queryKey });
  const save = useMutation({
    mutationFn: ({ body, id }: { body: MilestoneBody; id: string | undefined }) =>
      id
        ? api("PUT /api/milestones/:id", { params: { id }, body })
        : api("POST /api/milestones", { body }),
    onSuccess: refresh,
  });
  const remove = useMutation({
    mutationFn: (id: string) => api("DELETE /api/milestones/:id", { params: { id } }),
    onSuccess: refresh,
  });
  return {
    onSave: (body: MilestoneBody, id?: string) => save.mutateAsync({ body, id }),
    onRemove: remove.mutateAsync,
  };
}
