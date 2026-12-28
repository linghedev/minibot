/** 里程碑按团队时区判断到期日，负责人直接使用成员目录。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { errorText } from "#lib/errors.ts";
import { milestoneQueries, useMilestoneActions } from "#lib/milestones/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { MilestonesView } from "#views/milestones.tsx";

/** 三份数据都齐全后才开放编辑。 */
export function MilestonesPage() {
  const list = useQuery(milestoneQueries.list());
  const members = useQuery(accountQueries.members());
  const settings = useQuery(settingsQueries.settings());
  const actions = useMilestoneActions();
  const failed = [list, members, settings].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="里程碑"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!list.data || !members.data || !settings.data) return <Loading />;
  return (
    <MilestonesView
      items={list.data}
      members={members.data}
      timezone={settings.data.timezone}
      {...actions}
    />
  );
}
