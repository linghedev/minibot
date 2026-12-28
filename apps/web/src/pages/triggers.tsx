/** 团队的事件入口共用 Bot 和对话列表，仅取展开项的历史。 */
import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { botQueries } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { triggerQueries, useSaveTrigger, useReplayTrigger } from "#lib/routines/queries.ts";
import { errorText } from "#lib/errors.ts";
import { Loading, LoadError } from "#components/layout/layout.tsx";
import { TriggersView } from "#views/triggers.tsx";

/** 登录后可管理所有 Bot 的触发器。 */
export function TriggersPage() {
  const bots = useQuery(botQueries.list());
  const chats = useQuery(chatQueries.list());
  const list = useQuery(triggerQueries.list());
  const [active, select] = useState("");
  const history = useQuery(triggerQueries.history(active));
  const save = useSaveTrigger();
  const replay = useReplayTrigger(active);
  const failed = [bots, chats, list].find((q) => q.isError);
  if (failed)
    return (
      <LoadError
        what="触发器列表"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    );
  if (!bots.data || !list.data || !chats.data) return <Loading />;
  return (
    <TriggersView
      bots={bots.data}
      chats={chats.data}
      routines={list.data}
      active={active}
      select={select}
      save={save.mutateAsync}
      replay={replay.mutateAsync}
      history={
        history.error ? (
          <LoadError
            what="触发历史"
            error={errorText(history.error)}
            onRetry={() => void history.refetch()}
          />
        ) : (
          (history.data ?? <Loading />)
        )
      }
    />
  );
}
