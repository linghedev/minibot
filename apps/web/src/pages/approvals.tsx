/** 审批和成员列表一起加载，以便显示发起人和审批人。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError, Page } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { approvalQueries, useApprovalActions } from "#lib/approvals/queries.ts";
import { errorText } from "#lib/errors.ts";
import { ApprovalsView } from "#views/approvals.tsx";

/** 当前成员变更时重新初始化表单。 */
export function ApprovalsPage() {
  const session = useQuery(accountQueries.session());
  const me = session.data?.state === "signedIn" ? session.data.member.id : "";
  const members = useQuery(accountQueries.members());
  const list = useQuery(approvalQueries.list(me));
  const actions = useApprovalActions();
  const failed = [session, members, list].find((q) => q.isError && !q.data);
  if (failed)
    return (
      <Page title="审批">
        <LoadError
          what="审批和成员列表"
          error={errorText(failed.error)}
          onRetry={() => void failed.refetch()}
        />
      </Page>
    );
  if (!members.data || !list.data || !me) return <Loading />;
  return (
    <ApprovalsView
      key={me}
      me={me}
      members={members.data}
      items={list.data}
      onCreate={actions.create}
      onDecide={(id, body) => actions.decide({ id, body })}
    />
  );
}
