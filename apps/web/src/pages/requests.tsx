/** 需求池的数据入口，保留当前筛选时也能收到其他成员的更新。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { requestList, useRequestActions } from "#lib/requests/queries.ts";
import { RequestsView } from "#views/requests.tsx";

/** 加载成功后再打开来自对话的草稿。 */
export function RequestsPage() {
  const query = useQuery(requestList);
  const actions = useRequestActions();
  if (query.data) return <RequestsView items={query.data} {...actions} />;
  if (query.isError)
    return (
      <LoadError
        what="需求池"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  return <Loading />;
}
