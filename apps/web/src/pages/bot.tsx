/**
 * Bot 页的对话常驻，按地址在旁边打开详情、例行任务、资料库或设置（PRD P-2）。
 * 工作环境状态来自 Bot；Runner 名称和高级设置的备选环境单独读取。
 */
import { useMemo } from "react";
import type { Bot, Machine, Owner } from "@minibot/protocol/api";
import { useInfiniteQuery, useQuery } from "@tanstack/react-query";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { BotFrame, type BotTab } from "#components/layout/bot-header.tsx";
import { LoadError, Loading, NotFound } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { botPatch } from "#lib/bots/form.ts";
import { isRunning } from "#lib/chats/messages.ts";
import { usePaths } from "#lib/paths.ts";
import { routineTarget, routineTargetText } from "#lib/routines/routines.ts";
import { accountQueries } from "#lib/account/queries.ts";
import { botQueries, useDeleteBot, useUpdateBot } from "#lib/bots/queries.ts";
import { chatQueries } from "#lib/chats/queries.ts";
import { connectionQueries } from "#lib/connections/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import {
  routineQueries,
  useCheckRoutine,
  useDeleteRoutine,
  useMakeupRoutine,
  useToggleRoutine,
  useTriggerRoutine,
} from "#lib/routines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { skillQueries } from "#lib/skills/queries.ts";
import { useConversation } from "./use-conversation.ts";
import { useNow } from "#lib/use-now.ts";
import { BotChatView } from "#views/bot/chat.tsx";
import { BotDetailsView } from "#views/bot/details.tsx";
import { LibraryPage } from "./library.tsx";
import { UsagePanel } from "./usage.tsx";
import { BotRoutinesView } from "#views/bot/routines.tsx";
import { historyFilter } from "#views/bot/routine-history.logic.ts";
import { RoutineHistoryView } from "#views/bot/routine-history.tsx";
import { ImPanel, useImConversation } from "./im.tsx";
import { BotSettingsView } from "#views/bot/settings.tsx";

function BotConversation({ bot }: { bot: Bot }) {
  const now = useNow(false);
  const c = useConversation(bot.chatId);
  const { im, sheet } = useImConversation(bot.id, c.messages, now);
  const dir = useMemo(() => ({ ...c.dir, im }), [c.dir, im]);
  if (c.loading)
    return c.error ? <LoadError what="对话" error={c.error} onRetry={c.retry} /> : <Loading />;
  return (
    <>
      <BotChatView
        bot={bot}
        candidates={c.candidates}
        running={c.messages.some((m) => isRunning(m, bot.id))}
        messages={c.messages}
        older={c.older}
        dir={dir}
        now={now}
        onSend={c.onSend}
        onFillSecret={c.onFillSecret}
        upload={c.upload}
      />
      {sheet}
    </>
  );
}

function RoutinesTab({ bot }: { bot: Bot }) {
  const [params, setParams] = useSearchParams();
  const filter = historyFilter(params);
  const history = useInfiniteQuery({
    ...routineQueries.history(bot.id, filter ?? {}),
    enabled: !!filter,
  });
  const makeup = useMakeupRoutine(bot.id);
  if (!filter)
    return (
      <RoutineList
        bot={bot}
        onHistory={(id) => setParams(id ? { routineId: id } : { history: "all" })}
      />
    );
  return (
    <RoutineHistoryView
      bot={bot}
      filtered={!!(filter.routineId || filter.occurrence)}
      items={history.data?.pages.flatMap((page) => page.items)}
      hasMore={history.hasNextPage}
      loadingMore={history.isFetchingNextPage}
      error={history.isError ? errorText(history.error) : undefined}
      onBack={() => setParams({})}
      onAll={() => setParams({ history: "all" })}
      onRetry={() =>
        void (history.isFetchNextPageError ? history.fetchNextPage() : history.refetch())
      }
      onMore={() => void history.fetchNextPage()}
      onMakeup={(id) => makeup.mutateAsync(id)}
    />
  );
}

function RoutineList({ bot, onHistory }: { bot: Bot; onHistory: (id?: string) => void }) {
  const paths = usePaths();
  const navigate = useNavigate();
  const now = useNow(false);
  const routines = useQuery(routineQueries.list(bot.id));
  const chats = useQuery(chatQueries.list());
  const bots = useQuery(botQueries.list());
  const members = useQuery(accountQueries.members());
  const toggle = useToggleRoutine();
  const remove = useDeleteRoutine();
  const trigger = useTriggerRoutine();
  const check = useCheckRoutine();
  if (!routines.data)
    return routines.isError ? (
      <LoadError
        what="例行任务"
        error={errorText(routines.error)}
        onRetry={() => void routines.refetch()}
      />
    ) : (
      <Loading />
    );
  const list = routines.data;
  const find = (id: string) => {
    const routine = list.find((r) => r.id === id);
    // 列表里的卡片都来自同一份数据，找不到只可能是刚被别人删掉、列表还没刷新。
    if (!routine) throw new Error("这条例行任务已经被删除了");
    return routine;
  };
  return (
    <BotRoutinesView
      bot={bot}
      routines={list}
      mentions={
        new Set([
          ...(bots.data ?? []).map((b) => b.name),
          ...(members.data ?? []).map((m) => m.name),
        ])
      }
      now={now}
      chatName={(chatId) => routineTargetText(routineTarget({ chatId }, bot, chats.data))}
      onToggle={(id, enabled) => toggle.mutateAsync({ id, enabled })}
      onDelete={(id) => remove.mutateAsync(find(id))}
      onHistory={onHistory}
      onTrigger={async (id) => {
        const routine = find(id);
        if (routine.watch) {
          const result = await check.mutateAsync(routine);
          if (result.kind === "quiet") {
            if (result.error) throw new Error(result.error);
            return "quiet" as const;
          }
        } else {
          await trigger.mutateAsync(routine);
        }
        const target = routineTarget(routine, bot, chats.data);
        // 目标群聊已经被删掉时留在这一页：触发的结果只能从列表里的「上次」看。
        if (target.kind === "own") await navigate(paths.bot(bot.id));
        else if (target.kind === "group") await navigate(paths.chat(target.chatId));
      }}
    />
  );
}

function DetailsTab({ bot, machine }: { bot: Bot; machine: Machine | undefined }) {
  const now = useNow(false);
  const skills = useQuery(skillQueries.list());
  const connections = useQuery(connectionQueries.list());
  const own = (owner: Owner) => owner.kind === "bot" && owner.botId === bot.id;
  return (
    <BotDetailsView
      bot={bot}
      usage={<UsagePanel key={bot.id} botId={bot.id} />}
      machine={machine}
      now={now}
      skills={{
        list: skills.data?.filter((s) => own(s.owner)),
        error: skills.isError && !skills.data ? errorText(skills.error) : undefined,
        onRetry: () => void skills.refetch(),
      }}
      connections={{
        list: connections.data?.filter((c) => own(c.owner)),
        error: connections.isError ? errorText(connections.error) : undefined,
        onRetry: () => void connections.refetch(),
      }}
    />
  );
}

function SettingsTab({ bot, machine }: { bot: Bot; machine: Machine | undefined }) {
  const paths = usePaths();
  const navigate = useNavigate();
  const routines = useQuery(routineQueries.list(bot.id));
  const bots = useQuery(botQueries.list());
  const providers = useQuery(settingsQueries.providers());
  const settings = useQuery(settingsQueries.settings());
  const machines = useQuery(machineQueries.list());
  const updateBot = useUpdateBot();
  const deleteBot = useDeleteBot();
  if (!providers.data || !settings.data) {
    const failed = [providers, settings].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="可选的模型"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  return (
    <BotSettingsView
      im={<ImPanel key={bot.id} bot={bot} />}
      bot={bot}
      machine={machine}
      machines={{
        data: machines.data,
        error: machines.isError ? errorText(machines.error) : undefined,
        onRetry: () => void machines.refetch(),
      }}
      providers={providers.data}
      defaultModel={settings.data.defaultModel}
      takenNames={new Set(bots.data?.filter((b) => b.id !== bot.id).map((b) => b.name))}
      routines={{
        data: routines.data,
        error: routines.isError ? errorText(routines.error) : undefined,
        onRetry: () => void routines.refetch(),
      }}
      onSave={(draft) => updateBot.mutateAsync({ id: bot.id, ...botPatch(bot, draft) })}
      onMove={(machineId) => updateBot.mutateAsync({ id: bot.id, machineId })}
      onDelete={async () => {
        await deleteBot.mutateAsync(bot.id);
        await navigate(paths.home);
      }}
    />
  );
}

/**
 * Bot 页。
 * @param props.tab 当前是哪个标签，由路由表按地址给
 */
export function BotPage({ tab }: { tab: BotTab }) {
  const { botId } = useParams();
  const bots = useQuery(botQueries.list());
  const machines = useQuery(machineQueries.list());
  if (!bots.data)
    return bots.isError ? (
      <LoadError
        what="这个 Bot"
        error={errorText(bots.error)}
        onRetry={() => void bots.refetch()}
      />
    ) : (
      <Loading />
    );
  const bot = bots.data.find((b) => b.id === botId);
  if (!bot) return <NotFound what=" Bot" />;
  const machine = machines.data?.find((m) => m.id === bot.machineId);
  return (
    <BotFrame key={bot.id} bot={bot} active={tab} chat={<BotConversation bot={bot} />}>
      {tab === "details" && <DetailsTab bot={bot} machine={machine} />}
      {tab === "routines" && <RoutinesTab bot={bot} />}
      {tab === "library" && <LibraryPage bot={bot} />}
      {tab === "settings" && <SettingsTab bot={bot} machine={machine} />}
    </BotFrame>
  );
}
