/** 模板中心读取团队成员和群聊，创建后先刷新侧栏，再打开新的对话。 */
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { api } from "#lib/api.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { BlueprintsView } from "#views/blueprints.tsx";

/** 目录、导入和已有成员复用同一个预览与确认流程。 */
export function BlueprintsPage() {
  const paths = usePaths();
  const navigate = useNavigate();
  const client = useQueryClient();
  const catalog = useQuery({ queryKey: ["blueprints"], queryFn: () => api("GET /api/blueprints") });
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const failed = [catalog, bots, chats].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="模板中心"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!catalog.data || !bots.data || !chats.data) return <Loading />;
  return (
    <BlueprintsView
      catalog={catalog.data}
      bots={bots.data}
      chats={chats.data}
      onExport={(kind, id) =>
        kind === "team"
          ? api("GET /api/blueprints/chats/:id", { params: { id } })
          : api("GET /api/blueprints/bots/:id", { params: { id } })
      }
      onPreview={(body) => api("POST /api/blueprints/preview", { body })}
      onCreate={async (blueprint, context) => {
        const { botIds, groupId } = await api("POST /api/blueprints/instantiate", {
          body: { blueprint, context },
        });
        await Promise.all(
          [botQueries.list().queryKey, chatQueries.list().queryKey].map((queryKey) =>
            client.invalidateQueries({ queryKey }),
          ),
        );
        await navigate(groupId ? paths.chat(groupId) : paths.bot(botIds[0]!));
      }}
    />
  );
}
