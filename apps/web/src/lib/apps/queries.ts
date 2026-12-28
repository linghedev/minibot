/**
 * 应用首页包含可见应用和团队默认运行环境。详情按应用分开缓存，版本、权限或可见范围变化会作废整个前缀。
 * 离开详情时由查询缓存自动清理数据，删除后只需主动刷新应用列表。
 */
import type { ApiBody, HostedApp } from "@minibot/protocol/api";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 详情每次进入都核对访问权限，不在离开页面后保留管理日志。 */
export const appQueries = {
  all: () => ["apps"] as const,
  pins: () =>
    queryOptions({
      queryKey: [...appQueries.all(), "pins"] as const,
      queryFn: ({ signal }) => api("GET /api/apps/pins", { signal, cache: "no-store" }),
    }),
  list: () =>
    queryOptions({
      queryKey: [...appQueries.all(), "list"] as const,
      queryFn: ({ signal }) => api("GET /api/apps", { signal }),
    }),
  frame: (id: string, preview: boolean, version: number) =>
    queryOptions({
      queryKey: [...appQueries.all(), "frame", id, preview, version] as const,
      queryFn: ({ signal }) =>
        api("GET /api/apps/:id/frame", {
          params: { id },
          query: { mode: preview ? "preview" : "live", version },
          signal,
          cache: "no-store",
        }),
      gcTime: 0,
      staleTime: "static",
    }),
  detail: (id: string) =>
    queryOptions({
      queryKey: [...appQueries.all(), "detail", id] as const,
      queryFn: ({ signal }) => api("GET /api/apps/:id", { params: { id }, signal }),
      gcTime: 0,
      staleTime: 0,
    }),
};

/** 本页主动更新时直接使用返回的完整详情，列表由服务端重新计算可见性和顺序。 */
export function appMutations(client: QueryClient) {
  const listKey = appQueries.list().queryKey;
  const refresh = () => {
    void client.invalidateQueries({ queryKey: listKey });
    void client.invalidateQueries({ queryKey: appQueries.pins().queryKey });
  };
  const saved = (app: HostedApp) => {
    client.setQueryData(appQueries.detail(app.id).queryKey, app);
    refresh();
    return app;
  };
  return {
    pin: async (id: string, pinned: boolean) => {
      await api("PATCH /api/apps/:id/pin", { params: { id }, body: { pinned } });
      await client.invalidateQueries({ queryKey: appQueries.pins().queryKey });
    },
    configure: async (body: ApiBody<"PATCH /api/apps/hosting">) => {
      const settings = await api("PATCH /api/apps/hosting", { body });
      client.setQueryData(listKey, (list) => list && { ...list, settings });
    },
    update: (id: string, body: ApiBody<"PATCH /api/apps/:id">) =>
      api("PATCH /api/apps/:id", { params: { id }, body }).then(saved),
    switchRuntime: (id: string, body: ApiBody<"PATCH /api/apps/:id/runtime">) =>
      api("PATCH /api/apps/:id/runtime", { params: { id }, body }).then(saved),
    publish: (id: string, version: number) =>
      api("POST /api/apps/:id/publish", { params: { id }, body: { version } }).then(saved),
    rollback: (id: string, version: number) =>
      api("POST /api/apps/:id/rollback", { params: { id }, body: { version } }).then(saved),
    remove: async (id: string) => {
      await api("DELETE /api/apps/:id", { params: { id } });
      client.setQueryData(
        listKey,
        (list) => list && { ...list, apps: list.apps.filter((app) => app.id !== id) },
      );
      refresh();
    },
  };
}
