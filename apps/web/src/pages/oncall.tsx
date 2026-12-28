/** 值班页复用当前会话和团队成员目录，排班与交接共享同一份列表。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError, Page } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { oncallQueries, useChangeOncall } from "#lib/oncall/queries.ts";
import { errorText } from "#lib/errors.ts";
import { OncallView } from "#views/oncall.tsx";

/** 登录后的团队值班页。 */
export function OncallPage() {
  const session = useQuery(accountQueries.session());
  const members = useQuery(accountQueries.members());
  const roster = useQuery(oncallQueries.list());
  const change = useChangeOncall();
  const failed = [session, members, roster].find((q) => q.isError);
  if (failed)
    return (
      <Page title="值班">
        <LoadError
          what="值班表"
          error={errorText(failed.error)}
          onRetry={() => void failed.refetch()}
        />
      </Page>
    );
  if (session.data?.state !== "signedIn" || !members.data || !roster.data) return <Loading />;
  return (
    <OncallView
      roster={roster.data}
      members={members.data}
      me={session.data.member.id}
      onChange={change.mutateAsync}
    />
  );
}
