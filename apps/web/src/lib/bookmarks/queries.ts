/** 团队书签只取一份列表，搜索和分类切换无需重新请求。 */
import type { CreateBookmarkBody } from "@minibot/protocol/api";
import { queryOptions, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 书签列表也用于对话里新增时提示已有分类。 */
export const bookmarkQueries = {
  list: () =>
    queryOptions({ queryKey: ["bookmarks"] as const, queryFn: () => api("GET /api/bookmarks") }),
};

/** 本地修改后主动刷新，断线期间也能看到自己的操作。 */
export function useBookmarkActions() {
  const client = useQueryClient();
  const refresh = () => client.invalidateQueries({ queryKey: bookmarkQueries.list().queryKey });
  return {
    async save(body: CreateBookmarkBody, id?: string) {
      if (id) await api("PUT /api/bookmarks/:id", { params: { id }, body });
      else await api("POST /api/bookmarks", { body });
      await refresh();
    },
    async remove(id: string) {
      await api("DELETE /api/bookmarks/:id", { params: { id } });
      await refresh();
    },
  };
}
