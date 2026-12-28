/** 发布后立即更新详情，列表回到页面时重新加载其他成员的发布。 */
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import type { Handoff, PublishHandoff } from "@minibot/protocol/api";
import { api } from "#lib/api.ts";
import { draftFrom, type Material } from "./draft.ts";

/** 详情只读取最近两版。 */
export const handoffQueries = {
  list: () =>
    queryOptions({ queryKey: ["handoffs"], queryFn: () => api("GET /api/handoffs"), staleTime: 0 }),
  read: (id: string) =>
    queryOptions({
      queryKey: ["handoff", id],
      queryFn: () => api("GET /api/handoffs/:id", { params: { id } }),
      staleTime: 0,
    }),
};

/** 按选择顺序整理，每个对话取最近 200 条。 */
export async function generateDraft(
  items: Material[],
  members: Map<string, string>,
  bots: Map<string, string>,
) {
  const loaded: Material[] = [];
  for (const item of items) {
    loaded.push(
      item.chatId
        ? {
            ...item,
            messages: (
              await api("GET /api/chats/:id/messages", {
                params: { id: item.chatId },
                query: { limit: 200 },
              })
            ).messages,
          }
        : item,
    );
  }
  return draftFrom(loaded, members, bots);
}

/** 更新与创建共用发布操作，失败时由编辑页保留输入。 */
export function usePublishHandoff() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: PublishHandoff) => api("POST /api/handoffs", { body }),
    onSuccess: (pack) => {
      client.setQueryData<Handoff[]>(handoffQueries.read(pack.id).queryKey, (old) => [
        pack,
        ...(old ?? []).filter((row) => row.version === pack.version - 1),
      ]);
      void client.invalidateQueries({ queryKey: handoffQueries.list().queryKey });
    },
  });
}
