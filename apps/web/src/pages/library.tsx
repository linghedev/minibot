/**
 * 分别按页取文件和在线文档。Bot 页按交付者 ID 限定范围，团队页还能读到已删除的 Bot 交付的成果。
 * 文件预览和跳回对话由列表处理，交付或删除后的缓存刷新见 `lib/live/events.ts`。
 */
import type { Bot } from "@minibot/protocol/api";
import { useInfiniteQuery, useQuery, useQueryClient } from "@tanstack/react-query";
import { tagLibrary, useTagChange } from "#lib/tags/queries.ts";
import { TagsView } from "#views/tags.tsx";
import { useNavigate } from "react-router";
import { docEntry } from "#lib/docs/history.ts";
import { docMutations, docQueries, importDoc } from "#lib/docs/queries.ts";
import { usePaths } from "#lib/paths.ts";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { errorText } from "#lib/errors.ts";
import { fileQueries, useDeleteDeliverable } from "#lib/files/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { useNow } from "#lib/use-now.ts";
import { type LibraryFilter, LibraryResults, LibraryView } from "#views/library.tsx";

function Tags() {
  const result = useQuery(tagLibrary);
  const change = useTagChange();
  if (result.isError)
    return (
      <LoadError
        what="标签"
        error={errorText(result.error)}
        onRetry={() => void result.refetch()}
      />
    );
  if (!result.data) return <Loading />;
  return <TagsView library={result.data} onChange={change.mutateAsync} />;
}

function Results({ bot, filter }: { bot: Bot | undefined; filter: LibraryFilter }) {
  const now = useNow(false);
  const client = useQueryClient();
  const showFiles = filter.kind !== "doc" && filter.kind !== "trash";
  const showDocs = !filter.kind || filter.kind === "doc" || filter.kind === "trash";
  const items = useInfiniteQuery({
    ...fileQueries.library(bot?.id, {
      kind: filter.kind === "image" || filter.kind === "file" ? filter.kind : undefined,
      q: filter.q,
    }),
    enabled: showFiles,
  });
  const docs = useInfiniteQuery({
    ...docQueries.library(bot?.id, filter.q, filter.kind === "trash"),
    enabled: showDocs,
  });
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const settings = useQuery(settingsQueries.settings());
  const remove = useDeleteDeliverable();
  if (
    (showFiles && !items.data) ||
    (showDocs && !docs.data) ||
    !bots.data ||
    !chats.data ||
    !settings.data
  ) {
    const failed = [
      ...(showFiles ? [items] : []),
      ...(showDocs ? [docs] : []),
      bots,
      chats,
      settings,
    ].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="资料库"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const moreFiles = showFiles && items.hasNextPage;
  const moreDocs = showDocs && docs.hasNextPage;
  return (
    <LibraryResults
      bot={bot}
      bots={bots.data}
      chats={chats.data}
      filter={filter}
      items={showFiles ? (items.data?.pages.flat() ?? []) : []}
      docs={showDocs ? (docs.data?.pages.flat() ?? []) : []}
      onAccess={(doc) => client.fetchQuery(docQueries.permissions(doc.id))}
      onManage={bot ? undefined : (doc, body) => docMutations(client, doc.id).manage(body)}
      now={now}
      timezone={settings.data.timezone}
      onDelete={(item) => remove.mutateAsync(item.id)}
      more={
        moreFiles || moreDocs
          ? {
              files: moreFiles,
              docs: moreDocs,
              loading: items.isFetchingNextPage || docs.isFetchingNextPage,
              error:
                moreFiles && items.isFetchNextPageError
                  ? errorText(items.error)
                  : moreDocs && docs.isFetchNextPageError
                    ? errorText(docs.error)
                    : undefined,
              onLoad: (files, documents) => {
                if (files) void items.fetchNextPage({ cancelRefetch: false });
                if (documents) void docs.fetchNextPage({ cancelRefetch: false });
              },
            }
          : undefined
      }
    />
  );
}

/** 传入 Bot 时由对话旁的面板承载，不传时从侧栏进入团队资料库。 */
export function LibraryPage({ bot }: { bot?: Bot }) {
  const navigate = useNavigate();
  const paths = usePaths();
  const client = useQueryClient();
  return (
    <LibraryView
      tags={bot ? undefined : <Tags />}
      bot={bot}
      onImport={async (file) => {
        const { id } = await importDoc(client, file);
        void navigate(paths.doc(id), { state: docEntry });
      }}
    >
      {(filter) => <Results bot={bot} filter={filter} />}
    </LibraryView>
  );
}
