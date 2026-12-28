/** 侧栏与项目页共用成员可见的项目列表，写入后同时刷新项目清单。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { NewProject, ProjectChange } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";

/** 对话和资料库也会修改原件，重新进入项目时读取最新清单。 */
export const projectQueries = {
  list: () => queryOptions({ queryKey: ["projects"], queryFn: () => api("GET /api/projects") }),
  detail: (id: string) =>
    queryOptions({
      queryKey: ["projects", id],
      queryFn: () => api("GET /api/projects/:id", { params: { id } }),
      staleTime: 0,
      refetchInterval: 15000,
    }),
};
/** 创建成功后先刷新侧栏，再跳转到项目。 */
export function useNewProject() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: NewProject) => api("POST /api/projects", { body }),
    onSuccess: () => client.invalidateQueries({ queryKey: projectQueries.list().queryKey }),
  });
}
/** 移动会同时影响来源和目标。 */
export function useProjectChange(id: string) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ProjectChange) => api("PATCH /api/projects/:id", { params: { id }, body }),
    onSuccess: () => client.invalidateQueries({ queryKey: projectQueries.list().queryKey }),
  });
}
