/** 同时取成员和缺陷。消息菜单带来的草稿只在本次打开时使用。 */
import { useQuery } from "@tanstack/react-query";
import { useLocation, useNavigate } from "react-router";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { bugQueries, useSaveBug } from "#lib/bugs/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { BugsView } from "#views/bugs.tsx";

/** 关闭从消息打开的表单时清掉历史记录里的草稿。 */
export function BugsPage() {
  const bugs = useQuery(bugQueries.list());
  const members = useQuery(accountQueries.members());
  const save = useSaveBug();
  const location = useLocation();
  const navigate = useNavigate();
  const paths = usePaths();
  if (!bugs.data || !members.data) {
    const failed = [bugs, members].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="缺陷"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <BugsView
      bugs={bugs.data}
      members={members.data}
      draft={location.state}
      onClear={() => void navigate(paths.bugs, { replace: true })}
      onSave={save.mutateAsync}
    />
  );
}
