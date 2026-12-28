/** 侧栏和公告页共用查询，主动操作与其他成员的推送都刷新同一份列表。 */
import type { AnnouncementDraft } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";

/** 回执按当前会话返回，登出时随其他团队数据清掉。 */
export const announcementQueries = {
  list: () =>
    queryOptions({
      queryKey: ["announcements"] as const,
      queryFn: () => api("GET /api/announcements"),
    }),
};

type Change =
  | { kind: "save"; body: AnnouncementDraft; id?: string }
  | { kind: "read"; id: string; version: number }
  | { kind: "archive"; id: string };

/** 等页面和侧栏都刷新后再结束操作。 */
export function useAnnouncementChange() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (change: Change) => {
      if (change.kind === "save")
        return change.id
          ? api("PATCH /api/announcements/:id", { params: { id: change.id }, body: change.body })
          : api("POST /api/announcements", { body: change.body });
      const params = { id: change.id };
      return change.kind === "read"
        ? api("POST /api/announcements/:id/read", { params, body: { version: change.version } })
        : api("POST /api/announcements/:id/archive", { params });
    },
    onSuccess: () => client.invalidateQueries({ queryKey: announcementQueries.list().queryKey }),
  });
}
