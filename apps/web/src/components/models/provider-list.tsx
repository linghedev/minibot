/**
 * 模型 provider 的列表（PRD M-5）：设置页和首次访问的「接入模型」共用。pi 列出的 provider 有四十多个，
 * 所以列表有固定的最大高度、自己滚动，上面有一个按名称筛选的输入框。
 * 已接入的单独排在前面一组；只能在 server 上配置的（没有网页登录方式）收在最后，点开才显示。
 * 每一行右边放什么由外层决定（`children`）。
 */
import { type ReactNode, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Input } from "#components/ui/input.tsx";
import { groupProviders } from "#lib/settings/providers.ts";
import { cn } from "#lib/utils.ts";
import type { Provider } from "@minibot/protocol/api";

// 少于这个数量时不显示筛选框：一眼就能看完。
const FILTER_FROM = 8;

function ProviderItem({
  provider,
  children,
}: {
  provider: Provider;
  children: (provider: Provider) => ReactNode;
}) {
  return <li className="flex flex-wrap items-center gap-3 px-3 py-2.5">{children(provider)}</li>;
}

/**
 * 只画 provider 的列表，没有筛选框。设置页的「已接入」列表用它。
 * @param props.children 画一行的内容，参数是这一行的 provider；返回的内容放进 `<li>` 里
 */
export function ProviderRows({
  providers,
  children,
}: {
  providers: readonly Provider[];
  children: (provider: Provider) => ReactNode;
}) {
  return (
    <ul className="flex max-h-80 flex-col divide-y overflow-y-auto rounded-lg border">
      {providers.map((p) => (
        <ProviderItem key={p.id} provider={p}>
          {children}
        </ProviderItem>
      ))}
    </ul>
  );
}

/**
 * provider 的接入方式和模型数，一行小字。设置页和首次访问的列表行共用。
 */
export function ProviderMeta({ provider }: { provider: Provider }) {
  const auth = provider.auth.map((a) => (a === "apiKey" ? "API key" : "账号登录")).join(" 或 ");
  return (
    <span className="block text-label-sm text-muted-foreground">
      {auth && `${auth} · `}
      {provider.models.length} 个模型
    </span>
  );
}

/**
 * provider 的选择列表：按名称或 id 筛选，已接入的单独一组，只能在 server 上配置的收在最后。
 * @param props.label 筛选框的可读名称，也是它的占位文字
 * @param props.children 画一行的内容，参数是这一行的 provider；返回的内容放进 `<li>` 里
 */
export function ProviderList({
  providers,
  label = "按名称找 provider",
  children,
}: {
  providers: readonly Provider[];
  label?: string;
  children: (provider: Provider) => ReactNode;
}) {
  const [query, setQuery] = useState("");
  const [serverOnlyOpen, setServerOnlyOpen] = useState(false);
  const searching = query.trim() !== "";
  const groups = groupProviders(providers, query);
  const shown = groups.connected.length + groups.available.length + groups.serverOnly.length;
  const showServerOnly = serverOnlyOpen || searching;
  const hasBefore = groups.connected.length > 0 || groups.available.length > 0;
  const sectionTitle = "border-b bg-muted/40 px-3 py-1.5 text-label-sm text-muted-foreground";
  return (
    <div className="flex flex-col gap-2">
      {providers.length >= FILTER_FROM && (
        <Input
          type="search"
          aria-label={label}
          placeholder={label}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      )}
      {shown === 0 ? (
        <p className="px-1 text-body-sm text-muted-foreground">
          没有名称里带「{query.trim()}」的 provider。
        </p>
      ) : (
        <div className="flex max-h-80 flex-col overflow-y-auto rounded-lg border">
          {groups.connected.length > 0 && (
            <section>
              <h3 className={sectionTitle}>已接入 · {groups.connected.length}</h3>
              <ul className="divide-y">
                {groups.connected.map((p) => (
                  <ProviderItem key={p.id} provider={p}>
                    {children}
                  </ProviderItem>
                ))}
              </ul>
            </section>
          )}
          {groups.available.length > 0 && (
            <section className={cn(groups.connected.length > 0 && "border-t")}>
              {groups.connected.length > 0 && (
                <h3 className={sectionTitle}>可接入 · {groups.available.length}</h3>
              )}
              <ul className="divide-y">
                {groups.available.map((p) => (
                  <ProviderItem key={p.id} provider={p}>
                    {children}
                  </ProviderItem>
                ))}
              </ul>
            </section>
          )}
          {groups.serverOnly.length > 0 && (
            <section className={cn(hasBefore && "border-t")}>
              {searching ? (
                <h3 className={sectionTitle}>只能在 server 上配置 · {groups.serverOnly.length}</h3>
              ) : (
                <button
                  type="button"
                  aria-expanded={serverOnlyOpen}
                  onClick={() => setServerOnlyOpen(!serverOnlyOpen)}
                  className="flex w-full cursor-pointer items-center justify-between gap-2 px-3 py-2.5 text-left text-label-sm text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <span>另有 {groups.serverOnly.length} 个只能在 server 上配置</span>
                  <Icon name={serverOnlyOpen ? "chevron-down" : "chevron-right"} />
                </button>
              )}
              {showServerOnly && (
                <ul className={cn("divide-y", !searching && "border-t")}>
                  {groups.serverOnly.map((p) => (
                    <ProviderItem key={p.id} provider={p}>
                      {children}
                    </ProviderItem>
                  ))}
                </ul>
              )}
            </section>
          )}
        </div>
      )}
    </div>
  );
}

/**
 * 没有任何网页接入方式的 provider（只能靠 server 上的环境变量或云厂商的凭证文件，如 Amazon Bedrock）在行尾显示的说明，
 * 代替「接入」按钮。
 */
export function ServerOnlyHint() {
  return (
    <span className="text-label-sm text-muted-foreground">只能在 server 上用环境变量配置</span>
  );
}
