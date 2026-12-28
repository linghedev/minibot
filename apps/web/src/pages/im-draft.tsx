/** 每张卡独立查询版本和投递回执，单聊和群聊共用，不把正文和操作权限填回消息。 */
import { useQuery } from "@tanstack/react-query";
import { ImDraftCard, type ImDraftViewer } from "#components/chat/im-draft.tsx";
import { errorText } from "#lib/errors.ts";
import { imQueries, useDecideImDraft } from "#lib/im/queries.ts";

/** 由对话页提供当前成员和姓名，成员更换后丢弃本地尚未保存的编辑。 */
export function ConversationImDraft({ id, meId, members }: ImDraftViewer) {
  const query = useQuery(imQueries.draft(id, meId));
  const decide = useDecideImDraft(id, meId);
  const actor = query.data?.decidedBy;
  return (
    <ImDraftCard
      key={meId}
      draft={query.data}
      actor={actor ? (members.get(actor)?.name ?? "已离开的成员") : undefined}
      error={query.error ? errorText(query.error) : undefined}
      retry={() => void query.refetch()}
      decide={decide.mutateAsync}
    />
  );
}
