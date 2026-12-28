/** 书签页加载全团队列表。对话只在打开表单时读取分类，不阻塞保存。 */
import { useQuery } from "@tanstack/react-query";
import { useState, type ReactNode } from "react";
import {
  BookmarkDialog,
  BookmarkFromChat,
  type MessageLink,
} from "#components/bookmark-dialog.tsx";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { bookmarkQueries, useBookmarkActions } from "#lib/bookmarks/queries.ts";
import { errorText } from "#lib/errors.ts";
import { BookmarksView, bookmarkCategories } from "#views/bookmarks.tsx";

/** 在当前对话上打开弹窗，保留阅读位置。 */
export function ChatBookmarks({ children }: { children: ReactNode }) {
  const [link, setLink] = useState<MessageLink>();
  const list = useQuery({ ...bookmarkQueries.list(), enabled: !!link });
  const { save } = useBookmarkActions();
  return (
    <BookmarkFromChat value={setLink}>
      {children}
      {link && (
        <BookmarkDialog
          initial={link}
          categories={bookmarkCategories(list.data ?? [])}
          onClose={() => setLink(undefined)}
          onSave={(body) => save({ ...body, messageId: link.messageId })}
        />
      )}
    </BookmarkFromChat>
  );
}

/** 登录后的团队书签入口。 */
export function BookmarksPage() {
  const list = useQuery(bookmarkQueries.list());
  const { save, remove } = useBookmarkActions();
  if (!list.data)
    return list.isError ? (
      <LoadError what="书签" error={errorText(list.error)} onRetry={() => void list.refetch()} />
    ) : (
      <Loading />
    );
  return <BookmarksView items={list.data} onSave={save} onRemove={remove} />;
}
