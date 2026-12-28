/** 成员从消息菜单进入核对页，确认后回到团队列表。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { decisionQueries, useDecisionActions } from "#lib/decisions/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { DecisionEditor, DecisionList } from "#views/decisions.tsx";

/** 来源参数只用于读草稿，打开页面不会保存。 */
export function DecisionsPage() {
  const [params] = useSearchParams();
  const id = params.get("from") ?? "";
  const navigate = useNavigate();
  const paths = usePaths();
  const { confirm, replace } = useDecisionActions();
  const draft = useQuery({ ...decisionQueries.draft(id), enabled: !!id });
  const list = useQuery({ ...decisionQueries.list(), enabled: !id });
  const query = id ? draft : list;
  if (query.isError && !query.data)
    return (
      <LoadError
        what="决策记录"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  if (id)
    return draft.data ? (
      <DecisionEditor
        key={id}
        draft={draft.data}
        onConfirm={async (body) => {
          await confirm.mutateAsync(body);
          void navigate(paths.decisions, { replace: true });
        }}
      />
    ) : (
      <Loading />
    );
  return list.data ? (
    <DecisionList
      records={list.data}
      onReplace={async (old, target) => {
        await replace.mutateAsync({ id: old, replacedBy: target });
      }}
    />
  ) : (
    <Loading />
  );
}
