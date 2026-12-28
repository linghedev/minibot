/** 交接包页面复用资料库和对话的查询，只在选材时读取来源列表。 */
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import type { PublishHandoff } from "@minibot/protocol/api";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { docQueries } from "#lib/docs/queries.ts";
import { fileQueries } from "#lib/files/queries.ts";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import type { Material } from "#lib/handoffs/draft.ts";
import { generateDraft, handoffQueries, usePublishHandoff } from "#lib/handoffs/queries.ts";
import { ButtonMore, HandoffList, HandoffReader, Picker, Editor } from "#views/handoffs.tsx";
import { useState } from "react";

function Sources({
  onDraft,
  onBack,
}: {
  onBack?: (() => void) | undefined;
  onDraft: (draft: PublishHandoff) => void;
}) {
  const bots = useQuery(botQueries.list());
  const members = useQuery(accountQueries.members());
  const chats = useQuery(chatQueries.list());
  const docs = useInfiniteQuery(docQueries.library(undefined, undefined, false));
  const files = useInfiniteQuery(fileQueries.library(undefined, {}));
  const failed = [bots, members, chats, docs, files].find((q) => q.isError && !q.data);
  if (failed)
    return (
      <LoadError
        what="交接资料"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!bots.data || !members.data || !chats.data || !docs.data || !files.data) return <Loading />;
  const names = new Map(bots.data.map((bot) => [bot.id, bot.name]));
  const authors = new Map(members.data.map((member) => [member.id, member.name]));
  const items: Material[] = chats.data.map((chat) =>
    chat.kind === "group"
      ? {
          source: { kind: "chat", id: chat.id, name: chat.name },
          chatId: chat.id,
          bot: names.get(chat.leadBotId ?? ""),
        }
      : {
          source: { kind: "bot", id: chat.botId, name: names.get(chat.botId) ?? "Bot" },
          bot: names.get(chat.botId),
          chatId: chat.id,
        },
  );
  for (const doc of docs.data.pages.flat())
    items.push({
      source: { kind: "doc", id: doc.id, name: doc.title },
      note: doc.summary,
      ...(doc.botId.startsWith("member-") ? { member: doc.botName } : { bot: doc.botName }),
    });
  for (const row of files.data.pages.flat())
    items.push({
      source: { kind: "file", id: row.file.id, name: row.file.name },
      note: row.note,
      bot: row.botName,
    });
  return (
    <Picker
      onBack={onBack}
      items={items}
      onGenerate={async (selected) => onDraft(await generateDraft(selected, authors, names))}
      more={
        <>
          {[docs, files].map(
            (query, i) =>
              query.hasNextPage && (
                <ButtonMore
                  key={i === 0 ? "文档" : "成果"}
                  label={i === 0 ? "文档" : "成果"}
                  pending={query.isFetchingNextPage}
                  error={query.error ? errorText(query.error) : ""}
                  load={() => void query.fetchNextPage()}
                />
              ),
          )}
        </>
      }
    />
  );
}

const picker = (onDraft: (newDraft: PublishHandoff) => void, onBack: () => void) => (
  <Sources onDraft={onDraft} onBack={onBack} />
);

/** 新建页面没有发布编号，发布成功后换成可分享的固定地址。 */
export function HandoffsPage() {
  const { id } = useParams();
  return <HandoffRoute key={id} id={id} />;
}
function HandoffRoute({ id }: { id: string | undefined }) {
  const paths = usePaths();
  const navigate = useNavigate();
  const publish = usePublishHandoff();
  const list = useQuery({ ...handoffQueries.list(), enabled: !id });
  const detail = useQuery({ ...handoffQueries.read(id ?? ""), enabled: !!id && id !== "new" });
  const [draft, setDraft] = useState<PublishHandoff>();
  const save = async (body: PublishHandoff) => {
    const pack = await publish.mutateAsync(body);
    setDraft(undefined);
    void navigate(paths.handoff(pack.id), { replace: true });
  };
  if (id === "new")
    return draft ? (
      <Editor
        picker={picker}
        initial={draft}
        onCancel={() => setDraft(undefined)}
        onPublish={save}
      />
    ) : (
      <Sources onDraft={setDraft} />
    );
  const query = id ? detail : list;
  if (!query.data)
    return query.isError ? (
      <LoadError
        what="交接包"
        error={errorText(query.error)}
        onRetry={() => void query.refetch()}
      />
    ) : (
      <Loading />
    );
  if (!id) return <HandoffList items={list.data ?? []} />;
  const current = detail.data?.[0];
  if (!current) return <Loading />;
  return (
    <HandoffReader picker={picker} current={current} previous={detail.data?.[1]} onPublish={save} />
  );
}
