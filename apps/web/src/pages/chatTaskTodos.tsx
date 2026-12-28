/** 待办页共用对话的团队成员和 Bot 目录。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { errorText } from "#lib/errors.ts";
import { chatTaskTodoList, useChangeChatTaskTodo } from "#lib/chatTaskTodos/queries.ts";
import { ChatTaskTodosView } from "#views/chatTaskTodos.tsx";

/** 列表和两个目录都就绪后才能编辑负责人或派发。 */
export function ChatTaskTodosPage() {
  const items = useQuery(chatTaskTodoList);
  const members = useQuery(accountQueries.members());
  const bots = useQuery(botQueries.list());
  const { mutateAsync } = useChangeChatTaskTodo();
  const failed = [items, members, bots].find((q) => q.error);
  if (failed)
    return (
      <LoadError
        what="待办"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!items.data || !members.data || !bots.data) return <Loading />;
  return (
    <ChatTaskTodosView
      items={items.data}
      members={members.data}
      bots={bots.data}
      change={(id, body) => mutateAsync({ id, body })}
    />
  );
}
