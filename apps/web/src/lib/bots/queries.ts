/** Bot 的取法和改法（PRD N-3、N-4）。 */
import type { CreateBotBody, UpdateBotBody } from "@minibot/protocol/api";
import { queryOptions, useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "#lib/api.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { routineQueries } from "#lib/routines/queries.ts";

/** Bot 这一类数据的查询，每一项直接交给 `useQuery`。 */
export const botQueries = {
  /** Bot 列表，按新建的先后排。每个 Bot 带着它的记忆副本和是否在执行。 */
  list: () => queryOptions({ queryKey: ["bots"] as const, queryFn: () => api("GET /api/bots") }),
};

/** 新建 Bot。成功后把它加进列表；它自带一个对话，所以对话列表重新取。 */
export function useCreateBot() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (body: CreateBotBody) => api("POST /api/bots", { body }),
    onSuccess: (bot) => {
      client.setQueryData(botQueries.list().queryKey, (bots) =>
        bots && !bots.some((b) => b.id === bot.id) ? [...bots, bot] : bots,
      );
      void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
    },
  });
}

/** 编辑 Bot。成功后直接换掉列表里的这一个。 */
export function useUpdateBot() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ id, ...body }: UpdateBotBody & { id: string }) =>
      api("PATCH /api/bots/:id", { params: { id }, body }),
    onSuccess: (bot) =>
      client.setQueryData(botQueries.list().queryKey, (bots) =>
        bots?.map((b) => (b.id === bot.id ? bot : b)),
      ),
  });
}

/** 删除 Bot。它自己的对话和例行任务一起被删。 */
export function useDeleteBot() {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (id: string) => api("DELETE /api/bots/:id", { params: { id } }),
    onSuccess: (_, id) => {
      client.setQueryData(botQueries.list().queryKey, (bots) => bots?.filter((b) => b.id !== id));
      client.removeQueries({ queryKey: routineQueries.list(id).queryKey });
      void client.invalidateQueries({ queryKey: chatQueries.list().queryKey });
    },
  });
}
