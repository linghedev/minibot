/** 会议列表和详情共用侧栏入口，详情地址可直接分享给团队成员。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { meetingQueries, useMeetingActions } from "#lib/meetings/queries.ts";
import { usePaths } from "#lib/paths.ts";
import { MeetingsView, MeetingReview } from "#views/meetings.tsx";

/** 只在打开详情时加载原始会议记录。 */
export function MeetingsPage() {
  const { id } = useParams();
  const paths = usePaths();
  const navigate = useNavigate();
  const { create, review } = useMeetingActions();
  const history = useQuery({ ...meetingQueries.history(), enabled: !id });
  const detail = useQuery({ ...meetingQueries.detail(id ?? ""), enabled: !!id });
  const query = id ? detail : history;
  if (query.error)
    return (
      <LoadError
        what="会议记录"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    );
  if (id && detail.data)
    return (
      <MeetingReview
        key={id}
        meeting={detail.data}
        onReview={async (body) => {
          await review.mutateAsync({ id, body });
        }}
      />
    );
  if (!id && history.data)
    return (
      <MeetingsView
        history={history.data}
        onCreate={async (body) => {
          const meeting = await create.mutateAsync(body);
          void navigate(paths.meeting(meeting.id));
        }}
      />
    );
  return <Loading />;
}
