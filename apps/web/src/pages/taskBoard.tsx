/** 看板从公共缓存读取团队、对话和时区，负责人使用最新的名称。 */
import { useQuery } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { kanbanTodoQueries, useKanbanTodos } from "#lib/kanbanTodos/queries.ts";
import { errorText } from "#lib/errors.ts";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { TaskBoardView } from "#views/taskBoard.tsx";

/** 关联信息齐全后再开放编辑，避免误清负责人和来源。 */
export function TaskBoardPage() {
  const kanbanTodos = useQuery(kanbanTodoQueries.list());
  const members = useQuery(accountQueries.members());
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const settings = useQuery(settingsQueries.settings());
  const actions = useKanbanTodos();
  if (!kanbanTodos.data || !members.data || !bots.data || !chats.data || !settings.data) {
    const failed = [kanbanTodos, members, bots, chats, settings].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="看板"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <TaskBoardView
      kanbanTodos={kanbanTodos.data}
      members={members.data}
      bots={bots.data}
      chats={chats.data}
      timezone={settings.data.timezone}
      {...actions}
    />
  );
}
