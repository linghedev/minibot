/** 从当前会话取个人催办，外框只显示到时仍未处理的数量。 */
import { useQuery } from "@tanstack/react-query";
import { Link, useMatch, useSearchParams } from "react-router";
import { Loading, LoadError, Page } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { nudgeQueries, useNudgeChange } from "#lib/nudges/queries.ts";
import { usePaths } from "#lib/paths.ts";
import { useNow } from "#lib/use-now.ts";
import { errorText } from "#lib/errors.ts";
import { NudgesView } from "#views/nudges.tsx";

/** 在线时按本地时钟提醒，重新打开页面也能看到未处理的到期项。 */
export function NudgeNotice({ memberId }: { memberId: string }) {
  const paths = usePaths();
  const [params] = useSearchParams();
  const here = useMatch(paths.nudges) && params.get("tab") !== "sent";
  const { data } = useQuery(nudgeQueries.list(memberId));
  const pending = data?.filter((n) => n.recipientId === memberId && n.handledAt === null) ?? [];
  const now = useNow(pending.length > 0);
  const due = pending.filter((n) => n.remindAt <= now).length;
  return due && !here ? (
    <Link to={paths.nudges} className="underline">
      {due} 条催办已到提醒时间，去处理
    </Link>
  ) : null;
}

/** 切换账号时重新创建表单和列表。 */
export function NudgesPage() {
  const session = useQuery(accountQueries.session());
  return session.data?.state === "signedIn" ? (
    <PersonalNudges key={session.data.member.id} me={session.data.member.id} />
  ) : (
    <Loading />
  );
}

function PersonalNudges({ me }: { me: string }) {
  const members = useQuery(accountQueries.members());
  const nudges = useQuery(nudgeQueries.list(me));
  const change = useNudgeChange();
  const failure = [members, nudges].find((q) => q.isError);
  if (failure || !members.data || !nudges.data)
    return (
      <Page title="催办">
        {failure ? (
          <LoadError
            what="催办"
            error={errorText(failure.error)}
            onRetry={() => void failure.refetch()}
          />
        ) : (
          <Loading />
        )}
      </Page>
    );
  return (
    <NudgesView
      me={me}
      members={members.data}
      items={nudges.data}
      onCreate={async (body) => {
        await change.mutateAsync(body);
      }}
      onFinish={async (id, action) => {
        await change.mutateAsync({ id, action });
      }}
    />
  );
}
