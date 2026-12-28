/** 知识库页只加载目录和 Bot。展开一份文档才请求对应片段。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { botQueries } from "#lib/bots/queries.ts";
import { errorText } from "#lib/errors.ts";
import { knowledgeQueries, useKnowledgeActions } from "#lib/knowledge/queries.ts";
import { KnowledgeView, ChunkList } from "#views/knowledge.tsx";

function Chunks({ id }: { id: string }) {
  const query = useQuery(knowledgeQueries.chunks(id));
  if (!query.data)
    return query.isError ? (
      <LoadError
        what="文档片段"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Loading />
    );
  return <ChunkList chunks={query.data} />;
}

/** 团队成员都可以管理同一批知识库。 */
export function KnowledgePage() {
  const bases = useQuery(knowledgeQueries.list());
  const bots = useQuery(botQueries.list());
  const { create, add, bind, remove } = useKnowledgeActions();
  if (!bases.data || !bots.data) {
    const failed = [bases, bots].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="知识库"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <KnowledgeView
      bases={bases.data}
      bots={bots.data}
      onCreate={(name) => create.mutateAsync(name)}
      onAdd={(id, body) => add.mutateAsync({ id, body })}
      onBind={(id, botId, bound) => bind.mutateAsync({ id, botId, bound })}
      onRemove={(id) => remove.mutateAsync(id)}
      renderChunks={(id) => <Chunks id={id} />}
    />
  );
}
