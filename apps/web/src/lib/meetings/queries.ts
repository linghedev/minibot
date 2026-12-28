/** 审核后用服务端返回的详情更新缓存，并让团队历史重新取数。 */
import type { CreateMeeting, Meeting, ReviewMeeting } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 打开页面时读取团队其他成员的最新修改。 */
export const meetingQueries = {
  history: () =>
    queryOptions({ queryKey: ["meetings"], queryFn: () => api("GET /api/meetings"), staleTime: 0 }),
  detail: (id: string) =>
    queryOptions({
      queryKey: ["meeting", id],
      queryFn: () => api("GET /api/meetings/:id", { params: { id } }),
      staleTime: 0,
    }),
};

/** 新建与审核共享缓存更新规则。 */
export function useMeetingActions() {
  const client = useQueryClient();
  const onSuccess = (meeting: Meeting) => {
    client.setQueryData(meetingQueries.detail(meeting.id).queryKey, meeting);
    void client.invalidateQueries({ queryKey: meetingQueries.history().queryKey });
  };
  const create = useMutation({
    mutationFn: (body: CreateMeeting) => api("POST /api/meetings", { body }),
    onSuccess,
  });
  const review = useMutation({
    mutationFn: ({ id, body }: { id: string; body: ReviewMeeting }) =>
      api("PATCH /api/meetings/:id", { params: { id }, body }),
    onSuccess,
  });
  return { create, review };
}
