/** 议程页同时获取参会人选项和团队议程。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { agendaQueries, useAgendaActions } from "#lib/agendas/queries.ts";
import { errorText } from "#lib/errors.ts";
import { AgendasView } from "#views/agendas.tsx";

/** 成员或议程读取失败时允许单独重试。 */
export function AgendasPage() {
  const agendas = useQuery(agendaQueries.list());
  const members = useQuery(accountQueries.members());
  const { create, change } = useAgendaActions();
  for (const query of [agendas, members])
    if (!query.data && query.isError)
      return (
        <LoadError
          what={query === agendas ? "议程" : "成员"}
          error={errorText(query.error)}
          onRetry={() => void query.refetch()}
        />
      );
  if (!agendas.data || !members.data) return <Loading />;
  return (
    <AgendasView
      agendas={agendas.data}
      members={members.data}
      onCreate={create}
      onChange={(id, body) => change({ id, body })}
    />
  );
}
