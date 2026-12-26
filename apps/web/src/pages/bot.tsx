/**
 * Bot 页的对话常驻，按地址在旁边打开详情、例行任务、成果或设置（PRD P-2）。
 * Bot 可以没有机器（D1），这时 `machine` 是 `undefined`，各标签按离线显示。
 */
import type { Bot, Machine, Owner } from "@minibot/protocol/api";
import { useQuery } from "@tanstack/react-query";
import { useNavigate, useParams } from "react-router";
import { BotFrame, type BotTab } from "#components/layout/bot-header.tsx";
import { deliverableWhere } from "#components/files/deliverable-list.tsx";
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
import { fileQueries, useDeleteDeliverable } from "#lib/files/queries.ts";
import { machineQueries } from "#lib/machines/queries.ts";
import {
  routineQueries,
  useDeleteRoutine,
  useToggleRoutine,
  useTriggerRoutine,
} from "#lib/routines/queries.ts";
import { settingsQueries } from "#lib/settings/queries.ts";
import { skillQueries } from "#lib/skills/queries.ts";
import { useConversation } from "./use-conversation.ts";
import { useNow } from "#lib/use-now.ts";
import { BotChatView } from "#views/bot/chat.tsx";
import { BotDetailsView } from "#views/bot/details.tsx";
import { BotDeliverablesView } from "#views/bot/deliverables.tsx";
import { BotRoutinesView } from "#views/bot/routines.tsx";
import { BotSettingsView } from "#views/bot/settings.tsx";

function BotConversation({ bot, machine }: { bot: Bot; machine: Machine | undefined }) {
  const now = useNow(false);
  const c = useConversation(bot.chatId);
  if (c.loading)
    return c.error ? <LoadError what="对话" error={c.error} onRetry={c.retry} /> : <Loading />;
  return (
    <BotChatView
      bot={bot}
      machine={machine}
      running={c.messages.some((m) => isRunning(m, bot.id))}
      messages={c.messages}
      older={c.older}
      dir={c.dir}
      now={now}
      onSend={c.onSend}
      onStop={c.onStop}
      onFillSecret={c.onFillSecret}
      upload={c.upload}
    />
  );
}

function RoutinesTab({ bot }: { bot: Bot }) {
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
      onTrigger={async (id) => {
        const routine = find(id);
        await trigger.mutateAsync(routine);
        const target = routineTarget(routine, bot, chats.data);
        // 目标群聊已经被删掉时留在这一页：触发的结果只能从列表里的「上次」看。
        if (target.kind === "own") await navigate(paths.bot(bot.id));
        else if (target.kind === "group") await navigate(paths.chat(target.chatId));
      }}
    />
  );
}

function DeliverablesTab({ bot }: { bot: Bot }) {
  const paths = usePaths();
  const now = useNow(false);
  const items = useQuery(fileQueries.botDeliverables(bot.id));
  const chats = useQuery(chatQueries.list());
  const settings = useQuery(settingsQueries.settings());
  const remove = useDeleteDeliverable();
  if (!items.data || !chats.data || !settings.data) {
    const failed = [items, chats, settings].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="成果"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const chatList = chats.data;
  return (
    <BotDeliverablesView
      bot={bot}
      items={items.data}
      now={now}
      timezone={settings.data.timezone}
      where={(item) => deliverableWhere(item, chatList, paths)}
      onDelete={(item) => remove.mutateAsync(item.id)}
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
      bot={bot}
      machine={machine}
      machines={machines.data ?? []}
      providers={providers.data}
      defaultModel={settings.data.defaultModel}
      takenNames={new Set(bots.data?.filter((b) => b.id !== bot.id).map((b) => b.name))}
      routineCount={routines.data?.length}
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
  if (!bots.data || !machines.data) {
    const failed = [bots, machines].find((q) => q.isError);
    return failed ? (
      <LoadError
        what="这个 Bot"
        error={errorText(failed.error)}
        onRetry={() => void failed.refetch()}
      />
    ) : (
      <Loading />
    );
  }
  const bot = bots.data.find((b) => b.id === botId);
  if (!bot) return <NotFound what=" Bot" />;
  const machine = machines.data.find((m) => m.id === bot.machineId);
  return (
    <BotFrame
      key={bot.id}
      bot={bot}
      machine={machine}
      active={tab}
      chat={<BotConversation bot={bot} machine={machine} />}
    >
      {tab === "details" && <DetailsTab bot={bot} machine={machine} />}
      {tab === "routines" && <RoutinesTab bot={bot} />}
      {tab === "deliverables" && <DeliverablesTab bot={bot} />}
      {tab === "settings" && <SettingsTab bot={bot} machine={machine} />}
    </BotFrame>
  );
}
