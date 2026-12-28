/** 迭代按团队设置中的时区分组，负责人取自成员列表。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { sprintQueries, useSprintActions } from "#lib/sprints/queries.ts";
import { errorText } from "#lib/errors.ts";
import { SprintsView } from "#views/sprints.tsx";
/** 计划、成员和团队时区齐备后开放编辑。 */
export function SprintsPage() {
  const plans = useQuery(sprintQueries.list());
  const members = useQuery(accountQueries.members());
  const settings = useQuery(settingsQueries.settings());
  const actions = useSprintActions();
  const failed = [plans, members, settings].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="迭代计划"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!plans.data || !members.data || !settings.data) return <Loading />;
  return (
    <SprintsView
      plans={plans.data}
      members={members.data}
      timezone={settings.data.timezone}
      {...actions}
    />
  );
}
