/** 同时读取成员和目标，成员离队后刷新目标上的负责人。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { goalQueries, useGoalChange } from "#lib/goals/queries.ts";
import { errorText } from "#lib/errors.ts";
import { GoalsView } from "#views/goals.tsx";
/** 已登录成员共用目标页。 */
export function GoalsPage() {
  const goals = useQuery(goalQueries.list());
  const members = useQuery(accountQueries.members());
  const session = useQuery(accountQueries.session());
  const change = useGoalChange();
  const failed = [goals, members, session].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="团队目标"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!goals.data || !members.data || session.data?.state !== "signedIn") return <Loading />;
  return (
    <GoalsView
      goals={goals.data}
      members={members.data}
      me={session.data.member.id}
      save={(body, goal) => change.mutateAsync({ body, goal })}
      remove={(remove) => change.mutateAsync({ remove })}
    />
  );
}
