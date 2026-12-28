/** 群聊投票只在窗口打开时刷新，缓存按成员隔离，避免切换账号显示别人的选择。 */
import type { CreatePoll, PollAction } from "@minibot/protocol/api";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { useState } from "react";

/** 修改后重新读取计票，其他成员的改动每五秒同步一次。 */
export function usePolls(id: string, memberId: string) {
  const [open, setOpen] = useState(false);
  const client = useQueryClient();
  const queryKey = ["polls", id, memberId];
  const params = { id };
  const list = useQuery({
    queryKey,
    queryFn: () => api("GET /api/chats/:id/polls", { params }),
    enabled: open,
    refetchInterval: 5000,
    staleTime: 0,
    gcTime: 0,
  });
  const save = useMutation({
    mutationFn: (body: CreatePoll | PollAction) =>
      "kind" in body
        ? api("POST /api/chats/:id/polls/action", { params, body })
        : api("POST /api/chats/:id/polls", { params, body }),
    onSettled: () => client.invalidateQueries({ queryKey }),
  });
  return {
    open,
    setOpen,
    data: list.data,
    error: list.isError ? errorText(list.error) : undefined,
    retry: () => void list.refetch(),
    save: save.mutateAsync,
  };
}
