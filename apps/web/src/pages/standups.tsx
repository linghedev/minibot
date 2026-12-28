/** 站会页面只在今天用当前成员名单计算未交人员。 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { errorText } from "#lib/errors.ts";
import { standupQueries, useSubmitStandup } from "#lib/standups/queries.ts";
import { StandupsView } from "#views/standups.tsx";

/** 默认跟随团队日期，选中历史日期后固定查看那一天。 */
export function StandupsPage() {
  const [day, setDay] = useState<string>();
  const query = useQuery(standupQueries.day(day));
  const session = useQuery(accountQueries.session());
  const members = useQuery({ ...accountQueries.members(), enabled: !day });
  const submit = useSubmitStandup();
  const failed = [query, session, ...(day ? [] : [members])].find((q) => q.isError && !q.data);
  if (failed)
    return (
      <LoadError
        what="站会"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!query.data || session.data?.state !== "signedIn" || (!day && !members.data))
    return <Loading />;
  return (
    <StandupsView
      key={query.data.day}
      data={query.data}
      meId={session.data.member.id}
      members={members.data ?? []}
      onDay={setDay}
      onSave={submit.mutateAsync}
    />
  );
}
