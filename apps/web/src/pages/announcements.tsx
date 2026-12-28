/** 公告页取当前成员的回执和公告，跨成员变更由连接事件刷新。 */
import { useQuery } from "@tanstack/react-query";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { announcementQueries, useAnnouncementChange } from "#lib/announcements/queries.ts";
import { AnnouncementsView } from "#views/announcements.tsx";

/** 已登录的团队成员均可发布。 */
export function AnnouncementsPage() {
  const list = useQuery(announcementQueries.list());
  const { mutateAsync } = useAnnouncementChange();
  if (list.isError)
    return (
      <LoadError what="公告" error={errorText(list.error)} onRetry={() => void list.refetch()} />
    );
  if (!list.data) return <Loading />;
  return (
    <AnnouncementsView
      posts={list.data}
      onSave={(body, id) => mutateAsync({ kind: "save", body, ...(id && { id }) })}
      onRead={({ id, version }) => mutateAsync({ kind: "read", id, version })}
      onArchive={(id) => mutateAsync({ kind: "archive", id })}
    />
  );
}
