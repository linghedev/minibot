/**
 * 新建 Bot 的弹窗接上 server 的那一层：机器、已有的 Bot、可选的模型从缓存取，创建成功后进到新 Bot 的页面。
 * 首页、侧栏的「+」和机器页的「新建 Bot」共用。
 */
import { useQuery } from "@tanstack/react-query";
import { useNavigate } from "react-router";
import { NewBotDialog } from "#components/bots/create-dialogs.tsx";
import { usePaths } from "#lib/paths.ts";
import { botQueries, useCreateBot } from "#lib/bots/queries.ts";
import { errorText } from "#lib/errors.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";

/**
 * @param props.machineId 预先选中的机器
 */
export function NewBot({
  open,
  onOpenChange,
  machineId,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  machineId?: string | undefined;
}) {
  const paths = usePaths();
  const navigate = useNavigate();
  const machines = useQuery(machineQueries.list());
  const bots = useQuery(botQueries.list());
  const providers = useQuery(settingsQueries.providers());
  const settings = useQuery(settingsQueries.settings());
  const createBot = useCreateBot();
  return (
    <NewBotDialog
      open={open}
      onOpenChange={onOpenChange}
      machineId={machineId}
      machines={machines.data}
      machineError={machines.isError ? errorText(machines.error) : undefined}
      onRetryMachines={() => void machines.refetch()}
      providers={providers.data ?? []}
      defaultModel={settings.data?.defaultModel}
      takenNames={new Set(bots.data?.map((b) => b.name))}
      onCreate={async ({ model, machineId: on, ...draft }) => {
        const bot = await createBot.mutateAsync({
          ...draft,
          ...(model && { model }),
          ...(on && { machineId: on }),
        });
        await navigate(paths.bot(bot.id));
      }}
    />
  );
}
