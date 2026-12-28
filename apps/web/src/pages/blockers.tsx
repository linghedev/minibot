/** 取团队阻塞和成员列表，登录状态由外框维护。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { blockerQueries, useCreateBlocker, useResolveBlocker } from "#lib/blockers/queries.ts";
import { errorText } from "#lib/errors.ts";
import { BlockersView } from "#views/blockers.tsx";

/** 成员和阻塞都加载完成再显示筛选。 */
export function BlockersPage() {
  const items = useQuery(blockerQueries.list());
  const members = useQuery(accountQueries.members());
  const session = useQuery(accountQueries.session());
  const create = useCreateBlocker(),
    resolve = useResolveBlocker();
  const failed = [items, members].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="阻塞或成员列表"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!items.data || !members.data || session.data?.state !== "signedIn") return <Loading />;
  return (
    <BlockersView
      items={items.data}
      members={members.data}
      meId={session.data.member.id}
      create={create.mutateAsync}
      resolve={resolve.mutateAsync}
    />
  );
}
