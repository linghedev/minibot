/** 匿名填写不接工作台的实时连接，结果页定期重取，公开页单独缓存。 */
import type { Intake } from "@minibot/protocol/api";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 每次进入都检查是否已关闭。 */
export const intakeQueries = {
  list: () =>
    queryOptions({
      queryKey: ["intake"],
      queryFn: () => api("GET /api/intake"),
      staleTime: 0,
      refetchInterval: 15000,
    }),
  results: (id: string) =>
    queryOptions({
      queryKey: ["intake", id],
      queryFn: () => api("GET /api/intake/:id", { params: { id } }),
      staleTime: 0,
      refetchInterval: (q) => (q.state.data?.closed ? false : 10000),
    }),
  fill: (id: string) =>
    queryOptions({
      queryKey: ["fill", id],
      queryFn: () => api("GET /api/fill/:id", { params: { id } }),
      staleTime: 0,
    }),
};
/** 修改后刷新同一浏览器的列表和详情。 */
export function useIntakeActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: ["intake"] });
  return {
    async publish(body: Intake) {
      const form = await api("POST /api/intake", { body });
      void refresh();
      return form;
    },
    async close(id: string) {
      await api("POST /api/intake/:id/close", { params: { id } });
      await Promise.all([refresh(), client.invalidateQueries({ queryKey: ["fill", id] })]);
    },
    async submit(id: string, answers: string[][]) {
      await api("POST /api/fill/:id", { params: { id }, body: { answers } });
      void refresh();
    },
  };
}
