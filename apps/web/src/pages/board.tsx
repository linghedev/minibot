/** 看板只在打开时轮询，发起成功先放入缓存，详情和分列共享同一份进度。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { errorText } from "#lib/errors.ts";
import { BoardView } from "#views/board.tsx";
import type { BoardTask } from "@minibot/protocol/api";

/** 登录后的团队任务入口。 */
export function BoardPage() {
  const client = useQueryClient();
  const bots = useQuery(botQueries.list());
  const tasks = useQuery({
    queryKey: ["board"],
    queryFn: () => api("GET /api/board"),
    refetchInterval: 2500,
  });
  const saved = useQuery({ queryKey: ["workflows"], queryFn: () => api("GET /api/workflows") });
  const failed = [tasks, bots, saved].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="看板"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!tasks.data || !bots.data || !saved.data) return <Loading />;
  return (
    <BoardView
      tasks={tasks.data}
      bots={bots.data}
      saved={saved.data}
      start={async (body) => {
        const task = await api("POST /api/workflow-runs", { body });
        await client.cancelQueries({ queryKey: ["board"] });
        client.setQueryData<BoardTask[]>(["board"], (old) => [
          task,
          ...(old ?? []).filter((t) => t.id !== task.id),
        ]);
        return task.id;
      }}
    />
  );
}
