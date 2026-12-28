/** 应用列表和按地址打开的详情。仅管理者需要取成员和 Bot 名单，读取失败不影响预览或查看版本。 */
import type { AppHosting } from "@minibot/protocol/api";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router";
import { Loading, LoadError, NotFound } from "#components/layout/layout.tsx";
import { accountQueries } from "#lib/account/queries.ts";
import { appMutations, appQueries } from "#lib/apps/queries.ts";
import { sendMessage } from "#lib/chats/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { ApiFailure, errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { launchUrl } from "#views/apps/apps.logic.ts";
import { AppDetailsView } from "#views/apps/details.tsx";
import { RunAppView } from "#views/apps/run.tsx";
import { AppPreview } from "./app-preview.tsx";
import { AppsView } from "#views/apps/overview.tsx";

/** 置顶入口每次按当前成员重新核对可见性，失去权限时立即卸载应用。 */
export function RunAppPage() {
  const id = useParams().appId!;
  const detail = useQuery(appQueries.detail(id));
  if (detail.error instanceof ApiFailure && detail.error.status === 404)
    return <NotFound what="应用" />;
  if (detail.error)
    return (
      <LoadError
        what="应用"
        error={errorText(detail.error)}
        onRetry={() => void detail.refetch()}
      />
    );
  if (!detail.data) return <Loading />;
  return <RunAppView app={detail.data} Frame={AppPreview} />;
}

function AppDetails({ id, settings }: { id: string; settings: AppHosting | undefined }) {
  const navigate = useNavigate();
  const paths = usePaths();
  const actions = appMutations(useQueryClient());
  const detail = useQuery(appQueries.detail(id));
  const [params] = useSearchParams();
  const launch = params.get("launch");
  const target =
    launch === "preview"
      ? detail.data?.previewUrl
      : launch === "open"
        ? detail.data?.url
        : undefined;
  const next = launchUrl(target, window.location.origin);
  useEffect(() => {
    if (next) window.location.replace(next);
  }, [next]);
  const enabled = !next && !!detail.data?.canManage;
  const members = useQuery({ ...accountQueries.members(), enabled });
  const bots = useQuery({ ...botQueries.list(), enabled });
  if (detail.error) {
    if (detail.error instanceof ApiFailure && detail.error.status === 404)
      return <NotFound what="应用" />;
    return (
      <LoadError
        what="应用"
        error={errorText(detail.error)}
        onRetry={() => void detail.refetch()}
      />
    );
  }
  if (!detail.data || next) return <Loading />;
  const failed = [members, bots].find((item) => item.error);
  return (
    <AppDetailsView
      app={detail.data}
      settings={settings}
      onSwitch={(body) => actions.switchRuntime(id, body)}
      reload={{ pending: detail.isFetching, run: () => void detail.refetch() }}
      directory={
        failed ? (
          <LoadError
            what="成员和 Bot"
            error={errorText(failed.error)}
            onRetry={() => void failed.refetch()}
          />
        ) : members.data && bots.data ? (
          { members: members.data, bots: bots.data }
        ) : (
          <Loading />
        )
      }
      onUpdate={(body) => actions.update(id, body)}
      onPublish={(version) => actions.publish(id, version)}
      onRollback={(version) => actions.rollback(id, version)}
      onRemove={async () => {
        await actions.remove(id);
        await navigate(paths.apps, { replace: true });
      }}
    />
  );
}

/** 发布需求等同于发一条普通对话消息，项目由 Bot 提交代码后才创建。 */
export function AppsPage() {
  const { appId } = useParams();
  const paths = usePaths();
  const navigate = useNavigate();
  const client = useQueryClient();
  const actions = appMutations(client);
  const overview = useQuery(appQueries.list());
  if (appId) return <AppDetails key={appId} id={appId} settings={overview.data?.settings} />;
  if (overview.error)
    return (
      <LoadError
        what="应用列表"
        error={errorText(overview.error)}
        onRetry={() => void overview.refetch()}
      />
    );
  if (!overview.data) return <Loading />;
  return (
    <AppsView
      overview={overview.data}
      onAsk={async (bot, body) => {
        await sendMessage(client, bot.chatId, body);
        await navigate(paths.bot(bot.id));
      }}
      onConfigure={actions.configure}
    />
  );
}
