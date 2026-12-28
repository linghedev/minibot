/** 发布检查路由，读取团队清单并把写入结果交回表单。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { releaseQueries, useReleaseChange } from "#lib/release-checks/queries.ts";
import { ReleaseChecksView } from "#views/release-checks.tsx";

/** 首次加载失败时允许原地重试。 */
export function ReleaseChecksPage() {
  const lists = useQuery(releaseQueries.list());
  const save = useReleaseChange();
  if (!lists.data)
    return lists.isError ? (
      <LoadError
        what="发布检查"
        error={errorText(lists.error)}
        onRetry={() => void lists.refetch()}
      />
    ) : (
      <Loading />
    );
  return <ReleaseChecksView lists={lists.data} onSave={save.mutateAsync} />;
}
