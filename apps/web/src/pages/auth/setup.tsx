/**
 * 首次访问流程 `/setup`（PRD D-4）：创建第一个账号 → 接入一个模型 → 选默认模型 → 进主机 Bot 的对话。
 * 走到哪一步不另外存：还没有账号就是第 1 步；有了账号（已登录）之后看 server 上的数据，
 * 所以中途刷新页面会回到该在的那一步。server 上已经有可用的模型时跳过第 2 步。
 */
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Navigate, useNavigate } from "react-router";
import { PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { ModelLoginDialog } from "#components/models/model-login.tsx";
import { errorText } from "#lib/errors.ts";
import { useLiveConnection } from "#lib/live/live.ts";
import { usePaths } from "#lib/paths.ts";
import { accountQueries, useSetup } from "#lib/account/queries.ts";
import { settingsQueries, useUpdateSettings } from "#lib/settings/queries.ts";
import { useModelLogin } from "#lib/settings/use-model-login.ts";
import { EntryWait } from "./gate.tsx";
import { SetupView } from "#views/auth/onboarding.tsx";

const noop = () => {};

function CreateAccount() {
  const setup = useSetup();
  return (
    <SetupView
      step={0}
      hostBotId={PLACEHOLDER_BOT_ID}
      providers={undefined}
      defaultModel={undefined}
      error={setup.error ? errorText(setup.error) : undefined}
      pending={setup.isPending}
      onCreateAccount={(account) => setup.mutate(account)}
      onConnect={noop}
      onNext={noop}
      onDefaultModel={noop}
      onFinish={noop}
    />
  );
}

function ChooseModel() {
  // 接入模型的每一步从 `/ws` 来；这一页不在外框里，所以自己保持连接。
  useLiveConnection();
  const paths = usePaths();
  const navigate = useNavigate();
  const providers = useQuery(settingsQueries.providers());
  const settings = useQuery(settingsQueries.settings());
  const update = useUpdateSettings();
  const login = useModelLogin(providers.data);
  // 用户在这一页上做过的选择：点过「接入」就留在第 2 步，直到点「下一步」。没做过选择时按 server 上有没有可用的模型定。
  const [chosen, setChosen] = useState<1 | 2>();
  const [started, setStarted] = useState(false);

  // 默认模型已经选好、而这个人还没在这一页上动过：流程早就走完了（例如直接打开了这个地址）。
  if (settings.data?.defaultModel && !started) return <Navigate to={paths.home} replace />;

  const connected = providers.data?.some((p) => p.connected && p.models.length > 0);
  const failed = [providers, settings].filter((q) => q.isError && !q.data);
  const error = failed[0]
    ? `提供方列表没取到：${errorText(failed[0].error)}`
    : update.error && `没有选上：${errorText(update.error)}`;
  return (
    <>
      <SetupView
        step={chosen ?? (connected ? 2 : 1)}
        hostBotId={PLACEHOLDER_BOT_ID}
        providers={providers.data}
        defaultModel={settings.data?.defaultModel}
        error={error || undefined}
        onRetry={
          failed.length > 0
            ? () => {
                for (const q of failed) void q.refetch();
              }
            : undefined
        }
        pending={update.isPending}
        onCreateAccount={noop}
        onConnect={(providerId) => {
          setChosen(1);
          setStarted(true);
          login.start(providerId);
        }}
        onNext={() => setChosen(2)}
        onDefaultModel={(defaultModel) => {
          setStarted(true);
          update.mutate({ defaultModel });
        }}
        onFinish={() => void navigate(paths.home)}
      />
      <ModelLoginDialog
        provider={login.provider}
        step={login.step}
        onAnswer={login.answer}
        onRetry={login.retry}
        onClose={login.close}
      />
    </>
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
