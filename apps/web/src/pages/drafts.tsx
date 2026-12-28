/** 草稿箱页面定期读取异步平台回执和其他成员的操作。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { DraftsView } from "#views/drafts.tsx";

/** 提交后立即取回新的版本及处理记录。 */
export function DraftsPage() {
  const query = useQuery({
    queryKey: ["drafts"],
    queryFn: () => api("GET /api/drafts"),
    refetchInterval: 4000,
  });
  if (!query.data)
    return query.isError ? (
      <LoadError what="草稿" error={errorText(query.error)} onRetry={() => void query.refetch()} />
    ) : (
      <Loading />
    );
  return (
    <DraftsView
      inbox={query.data}
      act={async (id, body) => {
        try {
          await api("POST /api/drafts/:id", { params: { id }, body });
        } finally {
          await query.refetch();
        }
      }}
      configure={async (id, body) => {
        await api("PUT /api/drafts/policy/:id", { params: { id }, body });
        await query.refetch();
      }}
    />
  );
}
