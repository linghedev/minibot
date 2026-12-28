/** 发布说明页从团队接口读取版本与来源，确认成功后立即更新本地历史。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import type { Release } from "@minibot/protocol/api";
import { useLocation } from "react-router";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { ReleasesView } from "#views/releases.tsx";

/** 其他成员的发布在重新打开页面或窗口重新聚焦时刷新。 */
export function ReleasesPage() {
  const client = useQueryClient();
  const location = useLocation();
  const queryKey = ["releases"];
  const history = useQuery({ queryKey, queryFn: () => api("GET /api/releases"), staleTime: 0 });
  const sources = useQuery({
    queryKey: ["release-sources"],
    queryFn: () => api("GET /api/releases/sources"),
    staleTime: 0,
  });
  if (!history.data || !sources.data) {
    const failed = history.isError ? history : sources.isError ? sources : null;
    return failed ? (
      <LoadError
        what="发布说明"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <ReleasesView
      key={location.key}
      history={history.data}
      sources={sources.data}
      generate={(body) => api("POST /api/releases/draft", { body })}
      publish={async (body) => {
        const saved = await api("POST /api/releases", { body });
        client.setQueryData<Release[]>(queryKey, (old) => [saved, ...(old ?? [])]);
        return saved;
      }}
    />
  );
}
