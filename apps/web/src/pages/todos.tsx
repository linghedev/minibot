/** 团队待办和负责人名单分别订阅现有的实时缓存。 */
import { useQuery } from "@tanstack/react-query";
import { accountQueries } from "#lib/account/queries.ts";
import { todoQueries, useTodoActions } from "#lib/todos/queries.ts";
import { errorText } from "#lib/errors.ts";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { TodosView } from "#views/todos.tsx";

/** 等待成员列表后再展示可分配的子任务。 */
export function TodosPage() {
  const todos = useQuery(todoQueries.list());
  const members = useQuery(accountQueries.members());
  const actions = useTodoActions();
  if (!todos.data || !members.data) {
    const failed = [todos, members].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="团队待办"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return <TodosView todos={todos.data} members={members.data} actions={actions} />;
}
