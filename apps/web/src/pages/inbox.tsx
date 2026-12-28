/** 收件箱和侧栏共用当前成员的查询。回复沿用原对话的发送接口。 */
import { useQuery } from "@tanstack/react-query";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { chatQueries, useMarkInbox } from "#lib/chats/queries.ts";
import { api } from "#lib/api.ts";
import { errorText } from "#lib/errors.ts";
import { InboxView } from "#views/inbox.tsx";

/** 会话切换时丢弃上一个成员的筛选和回复草稿。 */
export function InboxPage() {
  const session = useQuery(accountQueries.session());
  const memberId = session.data?.state === "signedIn" ? session.data.member.id : "";
  const inbox = useQuery(chatQueries.inbox(memberId));
  const mark = useMarkInbox(memberId);
  if (inbox.isError)
    return (
      <LoadError
        what="待我处理"
        error={errorText(inbox.error)}
        onRetry={() => void inbox.refetch()}
      />
    );
  if (!inbox.data) return <Loading />;
  return (
    <InboxView
      key={memberId}
      items={inbox.data}
      onMark={async (item, status) => {
        await mark.mutateAsync({ id: item.id, body: { kind: item.kind, status } });
      }}
      onReply={async (item, text, clientMessageId) => {
        await api("POST /api/chats/:id/messages", {
          params: { id: item.chatId },
          body: { text, replyTo: item.messageId, clientMessageId },
        });
      }}
    />
  );
}
