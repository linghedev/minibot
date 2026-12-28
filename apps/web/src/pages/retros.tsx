/** 回顾页从团队列表定位当前轮次，地址可分享给其他成员。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { accountQueries } from "#lib/account/queries.ts";
import { retroQueries, useSaveRetro } from "#lib/retros/queries.ts";
import { usePaths } from "#lib/paths.ts";
import { errorText } from "#lib/errors.ts";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { RetroBoard, RetroList } from "#views/retros.tsx";
/** 登录后显示全部回顾或指定轮次。 */
export function RetrosPage() {
  const { retroId } = useParams();
  const paths = usePaths(),
    navigate = useNavigate();
  const list = useQuery(retroQueries.list()),
    members = useQuery(accountQueries.members()),
    session = useQuery(accountQueries.session());
  const save = useSaveRetro();
  const failed = [list, members, session].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="回顾"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!list.data || !members.data || session.data?.state !== "signedIn") return <Loading />;
  if (!retroId)
    return (
      <RetroList
        rows={list.data}
        create={async (body) => {
          const row = await save.mutateAsync({ body });
          void navigate(paths.retro(row.id));
        }}
      />
    );
  const row = list.data.find((r) => r.id === retroId);
  return row ? (
    <RetroBoard
      key={row.id}
      row={row}
      members={members.data}
      me={session.data.member.id}
      change={async (body) => {
        await save.mutateAsync({ id: row.id, body });
      }}
    />
  ) : (
    <NotFound what="回顾" />
  );
}
