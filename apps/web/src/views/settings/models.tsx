/**
 * 通用页快速切换默认模型，提供方页展开各自的可用模型。只有用户明确操作才会改团队默认值。
 * 接入过程由页面同步，退出前按当前配置说明对默认模型和各个 Bot 的影响。
 */
import { useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router";
import type { AuthMethod, Bot, Provider } from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import {
  AddProviderDialog,
  type ModelLogin,
  ModelLoginDialog,
} from "#components/models/model-login.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import { ProviderMark } from "#components/models/provider-list.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { FieldHint, Input } from "#components/ui/input.tsx";
import { usePaths } from "#lib/paths.ts";
import { modelName, providerModels } from "#lib/settings/model-select.ts";
import { disconnectImpact, modelAvailable, selectedProvider } from "#lib/settings/providers.ts";
import { formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

/** updatedAt 是上次取到目录的时间，刷新只读取接入配置，不向上游发起模型调用。 */
export type ModelSettings = {
  providers: readonly Provider[];
  defaultModel: string | undefined;
  bots: readonly Pick<Bot, "id" | "name" | "model">[];
  login: ModelLogin;
  updatedAt: number;
  onRefresh: () => Promise<unknown> | void;
  onDisconnect: (providerId: string) => Promise<unknown> | void;
  onDefaultModel: (model: string) => Promise<unknown> | void;
};

type Details = Pick<ModelSettings, "defaultModel" | "bots" | "onDisconnect"> & {
  provider: Provider;
};

function DisconnectProvider({ provider, defaultModel, bots, onDisconnect }: Details) {
  const [confirming, setConfirming] = useState(false);
  const disconnect = useAction(onDisconnect);
  const impact = disconnectImpact(provider, defaultModel, bots);
  return (
    <>
      <Button
        variant="destructive"
        size="sm"
        aria-label={zh`退出${provider.name}`}
        onClick={() => setConfirming(true)}
      >
        退出
      </Button>
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          if (disconnect.pending) return;
          setConfirming(open);
          disconnect.reset();
        }}
      >
        <AlertDialogContent className="max-h-[calc(100dvh-2rem)] overflow-y-auto wrap-anywhere">
          <AlertDialogTitle>退出「{provider.name}」？</AlertDialogTitle>
          <AlertDialogDescription asChild>
            <div className="space-y-3">
              <p>服务器上保存的凭证会被删除。如果服务器另有配置，提供方仍会保持接入。</p>
              {impact.defaultModel && (
                <p>
                  如果接入中断，默认模型 <span className="font-mono">{impact.defaultModel}</span>{" "}
                  会被清空。重新选择前，跟随默认模型的 Bot 都无法调用模型。
                </p>
              )}
              {impact.bots.length > 0 && (
                <p>
                  {impact.bots.map((b) => `「${b.name}」`).join("、")}
                  单独选用了它的模型。接入中断后，需要重新接入或给这些 Bot 换模型。
                </p>
              )}
              {!impact.defaultModel && !impact.bots.length && (
                <p>默认模型和各个 Bot 都没有用它的模型。</p>
              )}
            </div>
          </AlertDialogDescription>
          {disconnect.error && <FieldHint error>没有退出：{disconnect.error}</FieldHint>}
          <AlertDialogFooter>
            <AlertDialogCancel disabled={disconnect.pending}>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnect.pending}
              onClick={(e) => {
                e.preventDefault();
                void disconnect.run(provider.id).then((ok) => ok && setConfirming(false));
              }}
            >
              {disconnect.pending ? "正在退出" : "退出"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

function revealProvider(link: HTMLAnchorElement | null) {
  link?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function ProviderNav({
  providers,
  active,
  defaultModel,
}: {
  providers: readonly Provider[];
  active: Provider;
  defaultModel: string | undefined;
}) {
  const paths = usePaths();
  return (
    <nav
      aria-label="已接入的提供方"
      className="flex shrink-0 gap-2 overflow-x-auto overscroll-x-contain border-b px-2 @xs:gap-3 @xs:px-3 @sm:gap-4 @sm:px-4 @lg:gap-6 @lg:px-5"
    >
      {providers.map((provider) => {
        const selected = provider.id === active.id;
        return (
          <Link
            key={provider.id}
            ref={selected ? revealProvider : undefined}
            to={paths.provider(provider.id)}
            replace
            aria-current={selected ? "page" : undefined}
            className={cn(
              "flex max-w-full shrink-0 scroll-mx-2 items-center gap-1.5 border-b-2 py-3 text-left -outline-offset-2 @xs:scroll-mx-4 @xs:gap-2 @lg:gap-2.5",
              selected
                ? "border-foreground"
                : "border-transparent text-muted-foreground hover:border-border hover:text-foreground",
            )}
          >
            <ProviderMark provider={provider} />
            <span className="min-w-0">
              <span
                className={cn(
                  "block truncate text-label-md @xs:text-label-lg",
                  selected && "font-semibold",
                )}
                title={provider.name}
              >
                {provider.name}
              </span>
              <span className="mt-0.5 flex items-center gap-1.5 text-label-sm whitespace-nowrap text-muted-foreground">
                {provider.models.length} 个模型
                {defaultModel?.startsWith(`${provider.id}/`) && (
                  <span className="text-brand">· 默认</span>
                )}
              </span>
            </span>
          </Link>
        );
      })}
    </nav>
  );
}

function ProviderDetail({
  provider,
  defaultModel,
  bots,
  onDisconnect,
  onReplace,
  disabled,
  onSelect,
}: Details & {
  onReplace: (method: AuthMethod) => void;
  disabled: boolean;
  onSelect: (ref: string) => void;
}) {
  const [query, setQuery] = useState("");
  const models = providerModels(provider, query, defaultModel);
  const thinking = new Set(provider.thinkingModels);
  const method = provider.source;
  return (
    <section aria-label={zh`${provider.name}的模型`} className="flex min-h-0 flex-col">
      <div className="flex shrink-0 flex-col gap-3 px-4 py-3 @xl:flex-row @xl:items-center @xl:justify-between @xl:px-5">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-label-md text-muted-foreground">
          <span className="inline-flex items-center gap-1.5 text-success">
            <span className="size-1.5 rounded-full bg-online" />
            已接入
          </span>
          {method === "server" ? (
            <span className="border-l pl-2 text-label-sm">由服务器配置，需在服务器上停用</span>
          ) : (
            <>
              {method && provider.auth.includes(method) && (
                <Button variant="outline" size="sm" onClick={() => onReplace(method)}>
                  {method === "apiKey" ? "更换 API key" : "重新登录"}
                </Button>
              )}
              <DisconnectProvider {...{ provider, defaultModel, bots, onDisconnect }} />
            </>
          )}
        </div>
        {provider.models.length > 0 && (
          <div className="relative @xl:w-60 @xl:shrink-0">
            <Icon
              name="search"
              className="pointer-events-none absolute top-3 left-3 text-muted-foreground"
            />
            <Input
              type="search"
              className="pl-9"
              aria-label="搜索当前提供方的模型"
              placeholder="搜索模型"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
            />
          </div>
        )}
      </div>
      {query.trim() && models.length > 0 && (
        <p
          role="status"
          className="shrink-0 px-4 pb-2 text-label-sm text-muted-foreground @xl:px-5"
        >
          找到 {models.length} 个模型
        </p>
      )}
      <ul
        key={query}
        aria-label="可用模型"
        className="min-h-0 divide-y border-t px-4 @xl:px-5 @4xl/settings:overflow-y-auto"
      >
        {models.map((ref) => (
          <li key={ref} className="flex min-h-12 items-center gap-3 py-2 @lg:gap-6">
            <span className="flex min-w-0 flex-1 flex-col gap-x-3 gap-y-0.5 @md:flex-row @md:items-center @md:justify-between">
              <span className="font-mono text-mono-md wrap-anywhere" title={ref}>
                {modelName(ref)}
              </span>
              {thinking.has(ref) && (
                <span className="shrink-0 text-label-sm text-muted-foreground">支持思考</span>
              )}
            </span>
            <div className="flex shrink-0 justify-end @md:w-24">
              {ref === defaultModel ? (
                <Badge variant="brand">
                  <Icon name="check" />
                  默认模型
                </Badge>
              ) : (
                <Button
                  variant="outline"
                  size="sm"
                  aria-label={zh`将${modelName(ref)}设为默认模型`}
                  disabled={disabled}
                  onClick={() => onSelect(ref)}
                >
                  设为默认
                </Button>
              )}
            </div>
          </li>
        ))}
        {!models.length && (
          <li role="status" className="py-8 text-center text-body-sm text-muted-foreground">
            {query.trim() ? "没有匹配的模型" : "这个提供方暂时没有可用模型"}
          </li>
        )}
      </ul>
    </section>
  );
}

/** 通用页和提供方页共用可展开的团队用量。提供方页选中地址里指定的提供方，添加成功后转到它的详情。 */
export function ModelFields({
  overview,
  usage,
  providers,
  defaultModel,
  bots,
  login,
  updatedAt,
  onRefresh,
  onDisconnect,
  onDefaultModel,
}: ModelSettings & { overview: boolean; usage: React.ReactNode }) {
  const paths = usePaths();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const connected = providers.filter((p) => p.connected);
  const active = selectedProvider(providers, params.get("provider"), defaultModel);
  const [replacing, setReplacing] = useState<AuthMethod>();
  const setModel = useAction(onDefaultModel);
  const refresh = useAction(onRefresh);
  const available = providers.some((p) => !p.connected && p.auth.length);
  function select(ref: string) {
    void setModel.run(ref);
    if (overview) return;
    const target = connected.find((p) => ref.startsWith(`${p.id}/`));
    if (target && target.id !== active?.id)
      void navigate(paths.provider(target.id), { replace: true });
  }
  return (
    <section className="@container space-y-3">
      <div className="flex min-h-9 flex-wrap items-center justify-between gap-2 @md:pl-3">
        <h2 className={cn("text-headline-md", !overview && "@max-4xl/settings:sr-only")}>
          {overview ? "模型" : "模型提供方"}
        </h2>
        <div
          className={cn(
            "flex items-center gap-1 @xs:gap-2",
            !overview && "@max-4xl/settings:flex-1",
          )}
        >
          {!overview && (
            <>
              <span role="status" className="mr-auto text-label-sm text-muted-foreground">
                {refresh.done ? "已刷新" : "更新于"} {formatTime(updatedAt)}
              </span>
              <Button
                variant="ghost"
                size="sm"
                disabled={refresh.pending}
                onClick={() => void refresh.run()}
              >
                {refresh.pending ? "正在刷新" : "刷新"}
              </Button>
            </>
          )}
          {providers.length > 0 && (
            <AddProviderDialog
              providers={providers}
              login={login}
              onAdded={(id) => void navigate(paths.provider(id), { replace: true })}
            />
          )}
        </div>
      </div>
      {refresh.error && <FieldHint error>没有刷新：{refresh.error}</FieldHint>}
      {replacing && (
        <ModelLoginDialog
          provider={login.provider}
          step={login.step}
          replace={replacing}
          onAnswer={login.answer}
          onRetry={login.retry}
          onClose={() => {
            login.close();
            setReplacing(undefined);
          }}
        />
      )}
      {active ? (
        <>
          <Card className="gap-0 divide-y p-0">
            <div className="space-y-2 px-4 py-3.5">
              <div className="flex flex-col gap-2 @lg:flex-row @lg:items-center @lg:justify-between">
                <label htmlFor="default-model" className="shrink-0 text-label-lg">
                  默认模型
                </label>
                <div className="min-w-0 flex-1 @lg:max-w-112">
                  <ModelSelect
                    id="default-model"
                    providers={providers}
                    value={defaultModel}
                    disabled={setModel.pending}
                    onChange={(m) => m && select(m)}
                  />
                </div>
              </div>
              {setModel.pending ? (
                <FieldHint role="status">正在更改默认模型</FieldHint>
              ) : setModel.error ? (
                <FieldHint error role="alert">
                  没有改成：{setModel.error}
                </FieldHint>
              ) : (
                (!defaultModel || !modelAvailable(providers, defaultModel)) && (
                  <FieldHint error>
                    {defaultModel ? "默认模型已不可用" : "还没有选默认模型"}，跟随默认模型的 Bot
                    暂时无法调用模型。
                  </FieldHint>
                )
              )}
            </div>
            {overview && (
              <Link
                to={paths.setting("models")}
                replace
                className="flex items-center justify-between gap-4 rounded-b-xl px-4 py-4 hover:bg-accent"
              >
                <div className="min-w-0 space-y-1">
                  <h3 className="text-label-lg">模型提供方</h3>
                  <p className="truncate text-label-md text-muted-foreground">
                    <span className="@lg:hidden">已接入 {connected.length} 个提供方</span>
                    <span className="hidden @lg:inline">
                      {zh`已接入${connected.map((p) => p.name).join("、")}`}
                    </span>
                  </p>
                </div>
                <span className="inline-flex shrink-0 items-center gap-1 text-label-md text-brand">
                  管理提供方
                  <Icon name="chevron-right" />
                </span>
              </Link>
            )}
          </Card>
          {usage}
          {!overview && (
            <Card className="min-w-0 gap-0 overflow-hidden p-0 @4xl/settings:max-h-[max(24rem,calc(100dvh-12rem))]">
              <ProviderNav providers={connected} active={active} defaultModel={defaultModel} />
              <ProviderDetail
                key={active.id}
                provider={active}
                defaultModel={defaultModel}
                bots={bots}
                onDisconnect={onDisconnect}
                onReplace={(method) => {
                  setReplacing(method);
                  login.start(active.id, method);
                }}
                disabled={setModel.pending}
                onSelect={select}
              />
            </Card>
          )}
        </>
      ) : (
        <Card className="items-center gap-1 px-6 py-10 text-center">
          <h3 className="text-title">
            {defaultModel
              ? "默认模型已不可用"
              : providers.length
                ? "还没有接入模型提供方"
                : "服务器没有列出任何提供方"}
          </h3>
          <p className="text-body-sm text-muted-foreground">
            {!available ? (
              "请先在服务器上配置模型。"
            ) : defaultModel ? (
              <>
                重新接入 <span className="font-mono wrap-anywhere">{defaultModel}</span>{" "}
                所属的提供方，或添加其他提供方并选择默认模型。
              </>
            ) : (
              "添加提供方，填入 API key 或用账号登录，再选择团队默认模型。"
            )}
          </p>
        </Card>
      )}
      {!active && usage}
    </section>
  );
}
