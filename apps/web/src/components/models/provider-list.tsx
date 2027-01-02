/**
 * 设置和首次访问共用的提供方选择。常用项只决定展示顺序，能选哪些、有哪些登录方式以 server 的目录为准。
 * 已接入的不能重复添加。只能在服务器配置的单独列出，搜索时直接展开。
 */
import { useState } from "react";
import type { Provider } from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import { groupProviders, providerLogo } from "#lib/settings/providers.ts";
import { cn } from "#lib/utils.ts";

const common = [
  "openai-codex",
  "anthropic",
  "openai",
  "deepseek",
  "opencode-go",
  "opencode",
  "google",
  "github-copilot",
  "openrouter",
  "xai",
];

function initials(name: string) {
  const words = name
    .trim()
    .split(/[\s-]+/)
    .filter(Boolean);
  const letters =
    words.length > 1
      ? [Array.from(words[0]!)[0], Array.from(words.at(-1)!)[0]].join("")
      : name.match(/[A-Z]/g)?.slice(0, 2).join("") || Array.from(name.trim())[0] || "";
  return letters.toUpperCase();
}

/** 提供方入口和接入详情共用，旁边显示完整名称。没有品牌图片或加载失败时用缩写。 */
export function ProviderMark({ provider }: { provider: Pick<Provider, "id" | "name"> }) {
  const logo = providerLogo(provider.id);
  const [failed, setFailed] = useState<string>();
  const showLogo = logo && failed !== logo;
  const avatar = provider.id === "opencode" || provider.id === "opencode-go";
  return (
    <span
      aria-hidden="true"
      className={cn(
        "inline-grid size-8 shrink-0 place-items-center overflow-hidden rounded-md text-label-sm font-semibold",
        showLogo ? !avatar && "bg-white" : "bg-muted text-foreground",
      )}
    >
      {showLogo ? (
        <img
          src={logo}
          alt=""
          className={cn("size-full object-contain", !avatar && "p-1")}
          onError={() => setFailed(logo)}
        />
      ) : (
        initials(provider.name)
      )}
    </span>
  );
}

function ProviderChoice({
  provider,
  selected,
  choose,
}: {
  provider: Provider;
  selected: boolean;
  choose: () => void;
}) {
  const methods = provider.auth
    .map((method) => (method === "apiKey" ? "API key" : "账号登录"))
    .join(" 或 ");
  const disabled = provider.connected || !methods;
  return (
    <label
      className={cn(
        "relative flex min-w-0 items-center gap-3 rounded-lg border p-3 has-focus-visible:outline-2 has-focus-visible:outline-offset-2 has-focus-visible:outline-ring",
        !disabled && "cursor-pointer hover:bg-accent",
        selected && "border-brand bg-brand-container ring-1 ring-brand hover:bg-brand-container",
      )}
    >
      <input
        type="radio"
        name="provider"
        className="sr-only"
        value={provider.id}
        disabled={disabled}
        checked={selected}
        onChange={choose}
      />
      <ProviderMark provider={provider} />
      <span className="min-w-0 flex-1">
        <span className="block text-label-lg wrap-anywhere">{provider.name}</span>
        <span className="mt-0.5 block text-label-sm text-muted-foreground">
          {!provider.connected && methods && `${methods} · `}
          {provider.models.length} 个模型
        </span>
      </span>
      {provider.connected && (
        <span className="shrink-0 text-label-sm text-muted-foreground">已接入</span>
      )}
      {selected && (
        <span className="grid size-5 shrink-0 place-items-center rounded-full bg-brand text-background">
          <Icon name="check" />
        </span>
      )}
    </label>
  );
}

/** 选择后才发起接入。返回上一步时保留筛选和选中项，已被其他成员接入的选项立即失效。 */
export function ProviderList({
  providers,
  onConnect,
  onCancel,
  inDialog = false,
}: {
  providers: readonly Provider[];
  onConnect: (id: string) => void;
  onCancel?: (() => void) | undefined;
  inDialog?: boolean;
}) {
  const [query, setQuery] = useState("");
  const [choice, setChoice] = useState<string>();
  const [expanded, setExpanded] = useState(false);
  const { available, connected, serverOnly } = groupProviders(providers, query);
  const selected = available.find((p) => p.id === choice);
  const candidates = [...available, ...connected];
  const searching = Boolean(query.trim());
  const featured = searching ? [] : common.flatMap((id) => candidates.filter((p) => p.id === id));
  const other = candidates.filter((p) => !featured.includes(p));
  const grid = (items: Provider[]) => (
    <div className="grid grid-cols-1 gap-2.5 @lg:grid-cols-2">
      {items.map((p) => (
        <ProviderChoice
          key={p.id}
          provider={p}
          selected={p.id === selected?.id}
          choose={() => setChoice(p.id)}
        />
      ))}
    </div>
  );

  return (
    <form
      data-action-owner
      className="@container flex min-h-0 flex-1 flex-col"
      onSubmit={(event) => {
        event.preventDefault();
        if (selected) onConnect(selected.id);
      }}
    >
      <div className={cn("shrink-0 pb-3", inDialog && "px-4 pt-4 sm:px-6")}>
        <div className="relative">
          <Icon
            name="search"
            className="pointer-events-none absolute top-3 left-3 text-muted-foreground"
          />
          <Input
            type="search"
            className="pl-9"
            placeholder="搜索提供方或模型"
            aria-label="搜索提供方或模型"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
        </div>
      </div>
      <div
        key={query}
        role="radiogroup"
        aria-label="选择提供方"
        className={cn(
          "min-h-0 space-y-5 overflow-y-auto overscroll-contain py-1",
          inDialog ? "flex-1 px-4 pb-5 sm:px-6" : "h-[clamp(10rem,calc(100dvh-26rem),20rem)] px-1",
        )}
      >
        {featured.length > 0 && grid(featured)}
        {other.length > 0 && (
          <div className="space-y-2">
            {featured.length > 0 && <h3 className="text-title font-semibold">更多提供方</h3>}
            {grid(other)}
          </div>
        )}
        {serverOnly.length > 0 && (
          <div className="space-y-2">
            {searching ? (
              <h3 className="text-label-md text-muted-foreground">仅支持在服务器上配置</h3>
            ) : (
              <button
                type="button"
                className="flex min-h-10 w-full cursor-pointer items-center justify-between text-label-md text-muted-foreground hover:text-foreground"
                aria-expanded={expanded}
                onClick={() => setExpanded(!expanded)}
              >
                仅支持在服务器上配置 · {serverOnly.length}
                <Icon name={expanded ? "chevron-down" : "chevron-right"} />
              </button>
            )}
            {(expanded || searching) && grid(serverOnly)}
          </div>
        )}
        {candidates.length + serverOnly.length === 0 && (
          <p role="status" className="py-6 text-center text-body-sm text-muted-foreground">
            {searching ? "没有匹配的提供方或模型" : "服务器没有列出任何提供方"}
          </p>
        )}
      </div>
      <div
        className={cn(
          "flex shrink-0 items-center justify-end gap-2",
          inDialog ? "border-t px-4 py-3 sm:px-6" : "pt-3",
        )}
      >
        {selected && (
          <span className="mr-auto truncate text-label-md text-muted-foreground">
            {selected.name}
          </span>
        )}
        {onCancel && (
          <Button variant="ghost" onClick={onCancel}>
            取消
          </Button>
        )}
        <Button type="submit" disabled={!selected}>
          下一步
        </Button>
      </div>
    </form>
  );
}
