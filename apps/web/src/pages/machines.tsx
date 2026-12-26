/** 机器页：机器列表、每台机器上的 Bot、改名、移除、在这台机器上新建 Bot、加机器的命令（PRD P-3）。 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { LoadError, Loading } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { addMachineCommands } from "#lib/machines/commands.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { machineQueries, useRemoveMachine, useRenameMachine } from "#lib/machines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { useNow } from "#lib/use-now.ts";
import { NewBot } from "./new-bot.tsx";
import { MachinesView } from "#views/machines.tsx";

/** 机器页。加机器的命令用设置里的 server 地址和加入密钥拼。 */
export function MachinesPage() {
  const now = useNow(false);
  const machines = useQuery(machineQueries.list());
  const bots = useQuery(botQueries.list());
  const settings = useQuery(settingsQueries.settings());
  const rename = useRenameMachine();
  const remove = useRemoveMachine();
  const [newBotOn, setNewBotOn] = useState<string>();
  if (!machines.data || !bots.data || !settings.data) {
    const failed = [machines, bots, settings].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="机器列表"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <>
      <MachinesView
        machines={machines.data}
        bots={bots.data}
        addCommands={addMachineCommands(settings.data.serverUrl, settings.data.joinKey)}
        now={now}
        onRename={(id, name) => rename.mutateAsync({ id, name })}
        onRemove={(id) => remove.mutateAsync(id)}
        onNewBot={setNewBotOn}
      />
      <NewBot
        open={Boolean(newBotOn)}
        onOpenChange={(open) => !open && setNewBotOn(undefined)}
        machineId={newBotOn}
      />
    </>
  );
}
