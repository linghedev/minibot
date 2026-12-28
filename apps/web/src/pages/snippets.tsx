/** 团队片段列表的加载和删除，保存由外框提供给对话和本页。 */
import { useQuery } from "@tanstack/react-query";
import { snippetQueries, useRemoveSnippet } from "#lib/snippets/queries.ts";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { SnippetsView } from "#views/snippets.tsx";

/** 读取失败时允许重试。 */
export function SnippetsPage() {
  const query = useQuery(snippetQueries.list());
  const remove = useRemoveSnippet();
  if (query.isError)
    return (
      <LoadError
        what="代码片段"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  if (query.isPending) return <Loading />;
  return <SnippetsView items={query.data} onRemove={remove.mutateAsync} />;
}
