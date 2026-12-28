/** 导出弹窗挂载后才取历史消息。人员和 Bot 沿用页面的查询缓存。 */
import { useQuery } from "@tanstack/react-query";
import { ChatExportDialog, ExportPreview } from "#components/chat/chat-export.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { errorText } from "#lib/errors.ts";
import { Button } from "#components/ui/button.tsx";

type Props = { chatId: string; title: string };

function History({ chatId, title }: Props) {
  const history = useQuery(chatQueries.exportHistory(chatId));
  const members = useQuery(accountQueries.members());
  const bots = useQuery(botQueries.list());
  const failed = [history, members, bots].find((q) => q.isError);
  if (failed)
    return (
      <div role="alert">
        {errorText(failed.error)}{" "}
        <Button variant="outline" onClick={() => void failed.refetch()}>
          重试
        </Button>
      </div>
    );
  if (!history.data || !members.data || !bots.data) return <p role="status">正在读取对话…</p>;
  return (
    <ExportPreview
      title={title}
      messages={history.data}
      dir={{
        members: new Map(members.data.map((m) => [m.id, m])),
        bots: new Map(bots.data.map((b) => [b.id, b])),
      }}
    />
  );
}

/** 放在对话顶栏，关闭时释放导出专用的历史消息。 */
export function ChatExport(props: Props) {
  return (
    <ChatExportDialog title={props.title}>
      <History {...props} />
    </ChatExportDialog>
  );
}
