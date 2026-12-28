/** 取登录成员和团队工时，交给工时页按本地条件筛选。 */
import { useQuery } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { timeLogQueries, useWriteTimeLog } from "#lib/time-logs/queries.ts";
import { errorText } from "#lib/errors.ts";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { TimeLogsView } from "#views/time-logs.tsx";
/** 登录后从侧栏进入。 */
export function TimeLogsPage() {
  const session = useQuery(accountQueries.session());
  const logs = useQuery(timeLogQueries.list());
  const write = useWriteTimeLog();
  if (logs.isError && !logs.data)
    return (
      <LoadError what="工时" error={errorText(logs.error)} onRetry={() => void logs.refetch()} />
    );
  if (!logs.data || session.data?.state !== "signedIn") return <Loading />;
  return (
    <TimeLogsView meId={session.data.member.id} logs={logs.data} onWrite={write.mutateAsync} />
  );
}
