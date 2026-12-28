/** 数据表和成员列表就绪后才开放编辑，以便准确识别成员。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { errorText } from "#lib/errors.ts";
import { tableQueries, useTableChange } from "#lib/tables/queries.ts";
import { TablesView } from "#views/tables.tsx";
/** 同时支持重试表和成员列表。 */
export function TablesPage() {
  const tables = useQuery(tableQueries.list());
  const members = useQuery(accountQueries.members());
  const save = useTableChange();
  if (tables.error || members.error)
    return (
      <LoadError
        what="数据表"
        error={errorText(tables.error ?? members.error)}
        onRetry={() => {
          void tables.refetch();
          void members.refetch();
        }}
      />
    );
  if (!tables.data || !members.data) return <Loading />;
  return <TablesView tables={tables.data} members={members.data} save={save.mutateAsync} />;
}
