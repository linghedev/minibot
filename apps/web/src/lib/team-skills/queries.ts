/** 团队技能和执行历史共用缓存，打开页面时检查其他成员的修改。 */
import { queryOptions } from "@tanstack/react-query";
import type { TeamSkillBody, RunTeamSkillBody } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 运行中更频繁刷新结果，离开页面后停止轮询。 */
export const teamSkillQueries = {
  list: () =>
    queryOptions({
      queryKey: ["team-skills"],
      queryFn: () => api("GET /api/team-skills"),
      staleTime: 0,
      refetchInterval: (q) =>
        q.state.data?.some((s) => s.history.some((h) => h.status === "running")) ? 3000 : 30000,
    }),
  save: (body: TeamSkillBody, id?: string) =>
    id
      ? api("PUT /api/team-skills/:id", { params: { id }, body })
      : api("POST /api/team-skills", { body }),
  run: (id: string, body: RunTeamSkillBody) =>
    api("POST /api/team-skills/:id/run", { params: { id }, body }),
};
