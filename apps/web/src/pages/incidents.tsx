/** 事故和成员目录共用登录后的团队范围。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { incidentQueries, useIncidentChanges } from "#lib/incidents/queries.ts";
import { IncidentsView } from "#views/incidents.tsx";

/** 成员目录用于指定负责人，历史署名来自事故本身。 */
export function IncidentsPage() {
  const incidents = useQuery(incidentQueries.list());
  const members = useQuery(accountQueries.members());
  const changes = useIncidentChanges();
  const failed = [incidents, members].find((q) => q.error);
  if (failed?.error)
    return (
      <LoadError
        what="事故和成员"
        error={failed.error.message}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!incidents.data || !members.data) return <Loading />;
  return <IncidentsView incidents={incidents.data} members={members.data} {...changes} />;
}
