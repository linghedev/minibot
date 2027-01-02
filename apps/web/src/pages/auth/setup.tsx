/**
 * 首次访问流程 `/setup`（PRD D-4）：创建第一个账号 → 接入一个模型 → 选默认模型 → 进主机 Bot 的对话。
 * 走到哪一步不另外存：还没有账号就是第 1 步；有了账号（已登录）之后看 server 上的数据，
 * 所以中途刷新页面会回到该在的那一步。server 上已经有可用的模型时跳过第 2 步。
 */
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { errorText } from "#lib/errors.ts";
import { useLiveConnection } from "#lib/live/live.ts";
import { usePaths } from "#lib/paths.ts";
import { accountQueries, useSetup } from "#lib/account/queries.ts";
import { modelAvailable } from "#lib/settings/providers.ts";
import { settingsQueries, useUpdateSettings } from "#lib/settings/queries.ts";
import { useModelLogin } from "#lib/settings/use-model-login.ts";
import { EntryWait } from "./gate.tsx";
import { SetupView } from "#views/auth/onboarding.tsx";

function CreateAccount() {
  const setup = useSetup();
  return (
    <SetupView
      kind="account"
      hostBotId={PLACEHOLDER_BOT_ID}
      error={setup.error ? errorText(setup.error) : undefined}
      pending={setup.isPending}
      onCreateAccount={(account) => setup.mutate(account)}
    />
  );
}

function ChooseModel() {
  // 接入模型的每一步从 `/ws` 来；这一页不在外框里，所以自己保持连接。
  useLiveConnection();
  const paths = usePaths();
  const providers = useQuery(settingsQueries.providers());
  const settings = useQuery(settingsQueries.settings());
  const update = useUpdateSettings();
  const login = useModelLogin(providers.data);
  const saved = settings.data?.defaultModel;
  // 服务器移除凭证后，数据库中可能仍有原来的模型编号。
  if (saved && providers.data && modelAvailable(providers.data, saved) && !login.step)
    return <Navigate to={paths.home} replace />;

  const failed = [providers, settings].filter((q) => q.isError);
  return (
    <SetupView
      kind="models"
      hostBotId={PLACEHOLDER_BOT_ID}
      providers={settings.data && providers.data}
      login={login}
      error={
        failed[0] ? errorText(failed[0].error) : update.error ? errorText(update.error) : undefined
      }
      onRetry={
        failed.length
          ? () => {
              for (const q of failed) void q.refetch();
            }
          : undefined
      }
      pending={update.isPending}
      onFinish={(defaultModel) => update.mutate({ defaultModel })}
    />
  );
}

/** 首次访问流程。已经有账号而没登录时回首页，由那里显示登录页。 */
export function SetupPage() {
  const paths = usePaths();
  const session = useQuery(accountQueries.session());
  if (!session.data)
    return <EntryWait error={session.error} onRetry={() => void session.refetch()} />;
  switch (session.data.state) {
    case "setup":
      return <CreateAccount />;
    case "signedOut":
      return <Navigate to={paths.home} replace />;
    case "signedIn":
      return <ChooseModel />;
  }
}
