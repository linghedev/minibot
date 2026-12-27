/** 首页和侧栏共用的新建 Bot 入口。工作环境由 Server 分配，创建成功后进入对话。 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { NewBotDialog } from "#components/bots/create-dialogs.tsx";
import { usePaths } from "#lib/paths.ts";
import { botQueries, useCreateBot } from "#lib/bots/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";

/** 创建成功后打开 Bot 自己的对话。 */
export function NewBot({
  open,
  onOpenChange,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
}) {
  const paths = usePaths();
  const navigate = useNavigate();
  const bots = useQuery(botQueries.list());
  const providers = useQuery(settingsQueries.providers());
  const settings = useQuery(settingsQueries.settings());
  const createBot = useCreateBot();
  return (
    <NewBotDialog
      open={open}
      onOpenChange={onOpenChange}
      providers={providers.data ?? []}
      defaultModel={settings.data?.defaultModel}
      takenNames={new Set(bots.data?.map((b) => b.name))}
      onCreate={async (body) => {
        const bot = await createBot.mutateAsync(body);
        await navigate(paths.bot(bot.id));
      }}
    />
  );
}
