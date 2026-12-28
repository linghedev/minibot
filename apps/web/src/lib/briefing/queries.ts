/**
 * 待处理按账号缓存。任务、群聊和凭证等变化合并为一次重取，流式正文不触发请求。
 * 草稿由其他窗口决定或投递完成时可能没有对话事件，只有待确认和发送中才需定期核对。
 */
import type { ServerEvent } from "@minibot/protocol/api";
import { queryOptions, useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { api } from "#lib/api.ts";
import { subscribeLive } from "#lib/live/live.ts";

/** 退出外框即丢弃当前账号的摘要，设备请求仍只使用原私有查询。 */
export const briefingQueries = {
  all: () => ["briefing"] as const,
  list: (memberId: string) =>
    queryOptions({
      queryKey: [...briefingQueries.all(), memberId] as const,
      queryFn: ({ signal }) => api("GET /api/briefing", { signal, cache: "no-store" }),
      gcTime: 0,
      refetchInterval: (q) =>
        q.state.data?.hasSendingDrafts
          ? 3_000
          : q.state.data?.pending.some((item) => item.kind === "draft" && item.state === "pending")
            ? 15_000
            : false,
    }),
};

/** 只关心任务和待处理的状态变化。私有设备事件已经由设备查询处理。 */
export function affectsBriefing(event: ServerEvent) {
  switch (event.type) {
    case "run":
      return true;
    case "message":
      return !!event.message.run;
    case "part":
      return (
        event.part.kind === "secret" || (event.part.kind === "tool" && event.part.tool === "im")
      );
    case "changed":
      return ["chats", "bots", "settings", "routines", "connections"].includes(event.resource);
    default:
      return false;
  }
}

/** 只在外框订阅一次，桌面侧栏和窄屏抽屉共享结果。 */
export function useBriefing(memberId: string) {
  const client = useQueryClient();
  const query = useQuery(briefingQueries.list(memberId));
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = subscribeLive({
      onEvent(event) {
        if (timer || !affectsBriefing(event)) return;
        timer = setTimeout(() => {
          timer = undefined;
          const queryKey = briefingQueries.list(memberId).queryKey;
          void client.cancelQueries({ queryKey });
          void client.invalidateQueries({ queryKey });
        }, 200);
      },
    });
    return () => {
      clearTimeout(timer);
      stop();
    };
  }, [client, memberId]);
  return query;
}
