/** 只在查看发布检查时定期读取其他成员的修改，写入冲突后立即刷新。 */
import type { ReleaseChange } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 进行中和已结束的清单共用一份缓存。 */
export const releaseQueries = {
  list: () =>
    queryOptions({
      queryKey: ["release-checks"],
      queryFn: () => api("GET /api/release-checks"),
      refetchInterval: 10000,
    }),
};
/** 等列表更新后再关闭表单。 */
export function useReleaseChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: ReleaseChange) => api("POST /api/release-checks", { body }),
    onSettled: () => client.invalidateQueries({ queryKey: releaseQueries.list().queryKey }),
  });
}
