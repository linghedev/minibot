/** 术语表的查询和写入。确认前的候选词由页面视图保管。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { termQuery, useWriteTerm } from "#lib/glossary/queries.ts";
import { GlossaryView } from "#views/glossary.tsx";

/** 侧栏打开全团队共用的术语表。 */
export function GlossaryPage() {
  const query = useQuery(termQuery);
  const write = useWriteTerm();
  if (!query.data)
    return query.isError ? (
      <LoadError
        what="术语表"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Loading />
    );
  return (
    <GlossaryView
      terms={query.data}
      save={(body, id) => write.mutateAsync(id ? { id, body } : { body })}
      remove={(id) => write.mutateAsync({ id })}
    />
  );
}
