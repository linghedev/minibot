/**
 * 首页 `/`：直接进主机 Bot 的对话（PRD D-4）。主机上没有 Bot 时进第一个 Bot，没有 Bot 时复用侧栏的新建弹窗。
 */
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { useChatEntry } from "#components/chat/session.tsx";
import { EmptyState, LoadError, Loading, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";

/** 首页：有 Bot 时跳到该进的那个 Bot，没有时显示空状态。 */
export function HomePage() {
  const paths = usePaths();
  const { onNewBot } = useChatEntry();
  const bots = useQuery(botQueries.list());
  const machines = useQuery(machineQueries.list());
  if (!bots.data || !machines.data) {
    const failed = [bots, machines].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="Bot 列表"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const hosts = new Set(machines.data.filter((m) => m.isHost).map((m) => m.id));
  const target =
    bots.data.find((b) => b.machineId !== undefined && hosts.has(b.machineId)) ?? bots.data[0];
  if (target) return <Navigate to={paths.bot(target.id)} replace />;
  return (
    <EmptyState botId={PLACEHOLDER_BOT_ID} title="还没有 Bot">
      <Button onClick={onNewBot}>新建 Bot</Button>
    </EmptyState>
  );
}
