/**
 * 网页的入口：先问 server 现在的登录状态（`GET /api/session`），再决定显示什么（PRD D-4、A-1）。
 * 还没有任何账号时去首次访问流程；没登录时在原地显示登录页，地址不变，登录后看到的就是原本要去的那一页；
 * 已登录时显示外框和里面的页面。任何接口返回 401 时登录状态会被改成没登录（`lib/query-client.ts`），于是回到登录页。
 */
import { useQuery } from "@tanstack/react-query";
import { Navigate } from "react-router";
import { PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Button } from "#components/ui/button.tsx";
import { errorText } from "#lib/errors.ts";
import { usePaths } from "#lib/paths.ts";
import { accountQueries, useLogin } from "#lib/account/queries.ts";
import { AppShell } from "#pages/shell.tsx";
import { EntryCard, LoginView } from "#views/auth/onboarding.tsx";

/**
 * 登录前的页面等 server 回话时显示的东西：还在等时是空白（通常只有几十毫秒，不值得闪一下），
 * 没等到时说明原因并给一个「重试」。
 */
export function EntryWait({ error, onRetry }: { error: unknown; onRetry: () => void }) {
  if (!error) return <div className="min-h-dvh bg-background" />;
  return (
    <EntryCard
      botId={PLACEHOLDER_BOT_ID}
      mood="sad"
      title="打不开 minibot"
      description={errorText(error)}
    >
      <Button variant="outline" className="self-center" onClick={onRetry}>
        重试
      </Button>
    </EntryCard>
  );
}

function LoginPage() {
  const login = useLogin();
  return (
    <LoginView
      mode="login"
      hostBotId={PLACEHOLDER_BOT_ID}
      error={login.error ? errorText(login.error) : undefined}
      pending={login.isPending}
      onSubmit={({ email, password }) => login.mutate({ email, password })}
    />
  );
}

/** 按登录状态显示首次访问流程、登录页或正常页面。挂在路由表里所有要登录的页面外面。 */
export function Gate() {
  const paths = usePaths();
  const session = useQuery(accountQueries.session());
  if (!session.data)
    return <EntryWait error={session.error} onRetry={() => void session.refetch()} />;
  switch (session.data.state) {
    case "setup":
      return <Navigate to={paths.setup} replace />;
    case "signedOut":
      return <LoginPage />;
    case "signedIn":
      return <AppShell key={session.data.member.id} me={session.data.member} />;
  }
}
