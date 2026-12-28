/** 对话顶栏只查询当前对话的正文。输入期间隐藏上一次的结果，避免点到旧关键词的消息。 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { ConversationSearchBar } from "#components/chat/conversation-search.tsx";
import { chatQueries } from "#lib/chats/queries.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { errorText } from "#lib/errors.ts";

/** 外层按对话重建，切换时丢弃关键词和选中位置。 */
export function ConversationSearch({ chatId, botHeader }: { chatId: string; botHeader?: boolean }) {
  const [text, setText] = useState("");
  const [q, setQ] = useState("");
  useEffect(() => {
    const timer = setTimeout(() => setQ(text), 250);
    return () => clearTimeout(timer);
  }, [text]);
  const hits = useInfiniteQuery(chatQueries.search(text === q && chatId ? q : "", chatId));
  const members = useQuery(accountQueries.members());
  const bots = useQuery(botQueries.list());
  return (
    <ConversationSearchBar
      botHeader={botHeader}
      onQuery={setText}
      members={members.data ?? []}
      bots={bots.data ?? []}
      items={hits.data?.pages.flatMap((page) => page.items) ?? []}
      loading={text !== q || hits.isFetching}
      more={hits.hasNextPage}
      error={hits.error ? errorText(hits.error) : undefined}
      load={() => {
        if (hits.hasNextPage) void hits.fetchNextPage();
        else void hits.refetch();
      }}
    />
  );
}
