/** 分工页的查询和修改。保存后等列表刷新再关闭编辑器。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { roleQueries } from "#lib/roles/queries.ts";
import { RolesView } from "#views/roles.tsx";

/** 成员和 Bot 共用一份目录，成员另有待办。 */
export function RolesPage() {
  const client = useQueryClient();
  const roles = useQuery(roleQueries.list());
  const pending = useQuery(roleQueries.pending());
  const failed = [roles, pending].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="分工"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!roles.data || !pending.data) return <Loading />;
  const refresh = () => client.invalidateQueries(roleQueries.pending());
  return (
    <RolesView
      entries={roles.data}
      pending={pending.data}
      save={async ({ kind, id }, body) => {
        await api("PUT /api/roles/:kind/:id", { params: { kind, id }, body });
        await client.invalidateQueries(roleQueries.list());
      }}
      assign={async (body) => {
        await api("POST /api/role-handoffs", { body });
        await refresh();
      }}
      finish={async (id) => {
        await api("DELETE /api/role-handoffs/:id", { params: { id } });
        await refresh();
      }}
    />
  );
}
