/** 目标列表按团队共享，成功写入后立即重取，其他页面靠实时事件更新。 */
import type { Goal, GoalBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
/** 筛选在网页完成，所有负责人共用同一份缓存。 */
export const goalQueries = {
  list: () => queryOptions({ queryKey: ["goals"], queryFn: () => api("GET /api/goals") }),
};
/** 编辑沿用打开表单时的版本。 */
export function useGoalChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: async (
      change: { body: GoalBody; goal?: Goal | undefined } | { remove: string },
    ) => {
      if ("remove" in change)
        return api("DELETE /api/goals/:id", { params: { id: change.remove } });
      const { goal, body } = change;
      return goal
        ? api("PATCH /api/goals/:id", {
            params: { id: goal.id },
            body: { ...body, version: goal.version },
          })
        : api("POST /api/goals", { body });
    },
    onSuccess: () => client.invalidateQueries(goalQueries.list()),
  });
}
