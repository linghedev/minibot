/** Bot 的接入目录和个人账号共用详情。选择平台只切换界面，扫码和保存均要用户主动发起。 */
import { useRef, useState } from "react";
import {
  eventOnly,
  platformName,
  type Bot,
  type ImApp,
  type ImPlatform,
  type ImScan,
} from "@minibot/protocol/api";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { ImMark } from "#components/graphics/im-mark.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { Dialog, DialogContent, DialogTitle, DialogDescription } from "#components/ui/dialog.tsx";
import { Input, FieldHint } from "#components/ui/input.tsx";
import { formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";
import { cn } from "#lib/utils.ts";
import { platformGroups, platformOrder, setupStage } from "./im-settings.logic.ts";
import { Configure, Manage, type Actions, type Target } from "./im-setup.tsx";

type Props = {
  bot: Bot | undefined;
  bots?: readonly Bot[] | undefined;
  apps: ImApp[] | undefined;
  active: Target | undefined;
  actions: Actions;
  error?: string | undefined;
  scan?: ImScan | undefined;
  needsPin?: boolean;
  scanError?: string | undefined;
  connected?: ImApp | undefined;
};
const states = { ready: "已连接", off: "已断开", connecting: "连接中", error: "需要处理" };

function revealSelected(button: HTMLButtonElement | null) {
  button?.scrollIntoView({ block: "nearest" });
}

function Catalog({
  apps,
  selected,
  pick,
  showList,
}: {
  apps: ImApp[];
  selected: ImPlatform;
  pick: (platform: ImPlatform) => void;
  showList: boolean;
}) {
  const [query, search] = useState("");
  const groups = platformGroups(query);
  return (
    <div
      className={cn(
        "flex min-h-0 flex-col sm:border-r sm:bg-sidebar",
        !showList && "max-sm:hidden",
      )}
    >
      <div className="space-y-4 px-5 pt-5 pb-3">
        <h2 className="text-headline-md">聊天软件</h2>
        <div className="relative">
          <Icon
            name="search"
            className="pointer-events-none absolute top-1/2 left-3 -translate-y-1/2 text-muted-foreground"
          />
          <Input
            aria-label="搜索聊天软件"
            placeholder="搜索平台"
            type="search"
            value={query}
            onChange={(e) => search(e.target.value)}
            className="pl-9 sm:h-9"
          />
        </div>
      </div>
      <nav
        aria-label="选择聊天软件"
        className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain px-3 pb-5"
      >
        {Array.from(groups, ([name, options]) => (
          <section key={name}>
            <h3 className="px-3 pt-1 pb-2 text-label-sm text-muted-foreground">{name}</h3>
            <div className="space-y-1">
              {options.map((key) => {
                const app = apps.find((a) => a.platform === key);
                return (
                  <button
                    type="button"
                    key={key}
                    ref={selected === key ? revealSelected : undefined}
                    aria-current={selected === key ? "true" : undefined}
                    className="flex min-h-11 w-full cursor-pointer items-center gap-3 rounded-md px-3 py-2 text-left text-body-sm hover:bg-accent max-sm:min-h-13 sm:aria-current:bg-selected sm:aria-current:font-medium"
                    onClick={() => pick(key)}
                  >
                    <ImMark platform={key} size="list" />
                    <span className="min-w-0 flex-1 wrap-anywhere">
                      {key === "wecom"
                        ? "企业微信 · 智能机器人"
                        : key === "wecom_callback"
                          ? "企业微信 · 自建应用"
                          : platformName(key)}
                    </span>
                    {app && (
                      <span
                        className={cn(
                          "inline-flex items-center gap-1.5 text-label-sm",
                          app.state === "ready" ? "text-success" : "text-attention",
                        )}
                      >
                        <i className="size-1.5 rounded-full bg-current" />
                        <span className="sm:sr-only">{states[app.state]}</span>
                      </span>
                    )}
                    <Icon name="chevron-right" className="text-muted-foreground sm:hidden" />
                  </button>
                );
              })}
            </div>
          </section>
        ))}
        {!groups.size && (
          <div
            role="status"
            className="space-y-2 px-3 py-4 text-center text-body-sm text-muted-foreground"
          >
            <p>没有匹配的平台</p>
            <Button size="sm" variant="outline" onClick={() => search("")}>
              清空搜索
            </Button>
          </div>
        )}
      </nav>
    </div>
  );
}

function Progress({ app, platform }: { app: ImApp | undefined; platform: ImPlatform }) {
  const stage = setupStage(app);
  const events = eventOnly(platform);
  if (stage === "complete") return null;
  const index = stage === "test" ? 2 : stage === "bind" || stage === "events" ? 1 : 0;
  return (
    <ol
      aria-label="接入进度"
      className="mx-auto flex w-full max-w-xs items-center justify-center text-label-md"
    >
      {(events ? ["连接", "验证收件"] : ["连接", "绑定账号", "验证收件"]).map((label, i) => (
        <li
          key={label}
          aria-current={index === i ? "step" : undefined}
          className={cn(
            "flex items-center gap-1.5 whitespace-nowrap",
            i > 0 && "flex-1",
            index === i ? "font-medium" : "text-muted-foreground",
          )}
        >
          {i > 0 && <span className="mx-1.5 h-px flex-1 bg-border" />}
          <span
            className={cn(
              "grid size-5 place-items-center rounded-full text-label-sm",
              i < index
                ? "bg-success-container text-success"
                : i === index
                  ? "bg-primary text-primary-foreground"
                  : "bg-muted",
            )}
          >
            {i < index ? <Icon name="check" /> : i + 1}
          </span>
          {label}
        </li>
      ))}
    </ol>
  );
}

function Account({
  app,
  botName,
  personal,
  open,
}: {
  app: ImApp;
  botName: string;
  personal: boolean;
  open: () => void;
}) {
  const pending = personal ? 0 : app.places.filter((p) => !p.approved).length;
  const stage = setupStage(app);
  const next =
    stage === "bind"
      ? "绑定账号"
      : stage === "test" || stage === "events"
        ? "验证收件"
        : pending
          ? pending + " 个群待确认"
          : "管理";
  return (
    <button
      type="button"
      onClick={open}
      className="flex w-full cursor-pointer items-center gap-3 rounded-lg p-2 text-left hover:bg-accent"
    >
      <ImMark platform={app.platform} size="account" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-label-lg">{platformName(app.platform)}</span>
        <span className="mt-0.5 flex items-center gap-1.5 text-label-sm text-muted-foreground">
          <i
            className={cn(
              "size-1.5 shrink-0 rounded-full",
              app.state === "ready" ? "bg-online" : "bg-attention",
            )}
          />
          <span className="shrink-0">{states[app.state]}</span>
          <span className="truncate">{personal ? botName : app.name}</span>
        </span>
      </span>
      <span
        className={cn(
          "flex shrink-0 items-center gap-1 text-label-md",
          next === "管理" ? "text-muted-foreground" : "text-brand",
        )}
      >
        {next}
        <Icon name="chevron-right" />
      </span>
    </button>
  );
}

/** Bot 设置列出当前 Bot 的连接，个人设置只能操作已接入的账号。 */
export function ImSettings({
  bot,
  bots,
  actions,
  apps,
  active,
  scan,
  scanError,
  error,
  connected,
  needsPin,
}: Props) {
  const [showList, show] = useState(false);
  const trigger = useRef<HTMLElement | null>(null);
  const available =
    apps?.filter((a) => a.state !== "off" && (bot ? a.botId === bot.id : !eventOnly(a.platform))) ??
    [];
  const app =
    available.find((a) => a.botId === active?.botId && a.platform === active.platform) ?? connected;
  const name = bot?.name ?? bots?.find((b) => b.id === active?.botId)?.name ?? app?.name ?? "Bot";
  const first = platformOrder.find((p) => !available.some((a) => a.platform === p));
  const ready = app?.state === "ready";
  const title = active ? platformName(active.platform) : "";
  const complete = setupStage(app) === "complete";
  const open = (target: Target, list = false) => {
    if (!active && document.activeElement instanceof HTMLElement)
      trigger.current = document.activeElement;
    show(list);
    if (active?.botId !== target.botId || active.platform !== target.platform)
      actions.select(target);
  };
  return (
    <Card>
      <CardHeader>
        <CardTitle className="mr-auto">{bot ? "聊天软件" : "聊天账号"}</CardTitle>
        {bot && first && apps && !error && (
          <Button
            size="sm"
            variant={available.length ? "outline" : "default"}
            onClick={() => open({ botId: bot.id, platform: first }, true)}
          >
            <Icon name="plus" />
            接入聊天软件
          </Button>
        )}
      </CardHeader>
      {error ? (
        <div className="flex items-center gap-3">
          <FieldHint error>{error}</FieldHint>
          <Button size="sm" variant="outline" onClick={() => void actions.refresh()}>
            重试
          </Button>
        </div>
      ) : !apps ? (
        <CardDescription>正在读取连接…</CardDescription>
      ) : (
        !available.length &&
        (bot ? (
          <div className="flex items-center gap-3">
            <div className="flex -space-x-1.5" aria-hidden="true">
              {(["feishu", "telegram", "weixin"] as const).map((p) => (
                <span key={p} className="rounded-md bg-card p-1 ring-2 ring-card">
                  <ImMark platform={p} size="list" />
                </span>
              ))}
            </div>
            <CardDescription>从飞书、Telegram 或微信联系这个 Bot。</CardDescription>
          </div>
        ) : (
          <CardDescription>在 Bot 设置里接入聊天软件后，就能在这里绑定个人账号。</CardDescription>
        ))
      )}
      {available.length > 0 && (
        <div className="-mx-2 -mb-2 space-y-1">
          {available.map((a) => (
            <Account
              key={a.id}
              app={a}
              personal={!bot}
              botName={bots?.find((b) => b.id === a.botId)?.name ?? a.name}
              open={() => open({ botId: a.botId, platform: a.platform })}
            />
          ))}
        </div>
      )}
      {active && (
        <Dialog
          open
          onOpenChange={(v) => {
            if (!v) actions.select();
          }}
        >
          <DialogContent
            data-action-owner
            onCloseAutoFocus={(e) => {
              e.preventDefault();
              trigger.current?.focus({ preventScroll: true });
            }}
            onOpenAutoFocus={(e) => {
              e.preventDefault();
              if (e.target instanceof HTMLElement) e.target.focus({ preventScroll: true });
            }}
            className={cn(
              "max-h-[calc(100dvh-2rem)] grid-rows-1 gap-0 overflow-hidden p-0 text-body-sm max-sm:h-dvh max-sm:max-h-dvh max-sm:w-full max-sm:rounded-none max-sm:border-0",
              bot
                ? "h-[40rem] max-w-[50rem] sm:grid-cols-[14rem_minmax(0,1fr)] md:grid-cols-[15rem_minmax(0,1fr)]"
                : "max-w-lg",
            )}
          >
            <DialogTitle className="sr-only">{bot ? "接入聊天软件" : "聊天账号"}</DialogTitle>
            <DialogDescription className="sr-only">
              {name} · {title}
            </DialogDescription>
            {bot && (
              <Catalog
                apps={available}
                selected={active.platform}
                pick={(platform) => open({ platform, botId: bot.id })}
                showList={showList}
              />
            )}
            <div
              className={cn("flex min-h-0 min-w-0 flex-col", bot && showList && "max-sm:hidden")}
            >
              {bot && (
                <div className="px-3 pt-4 sm:hidden">
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => {
                      actions.clear();
                      show(true);
                    }}
                  >
                    <Icon name="chevron-right" className="rotate-180" />
                    全部平台
                  </Button>
                </div>
              )}
              <div
                key={active.platform}
                className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain px-5 pt-8 pb-8 sm:px-6 sm:pt-10 md:px-10"
              >
                <div className="mx-auto w-full max-w-sm shrink-0 space-y-6 sm:my-auto">
                  <div className="space-y-4 text-center">
                    <div className="flex items-center justify-center gap-2">
                      <BotAvatar id={active.botId} size={56} />
                      <span
                        className={cn(
                          "flex items-center gap-1.5",
                          ready ? "text-success" : "text-muted-foreground",
                        )}
                        aria-hidden="true"
                      >
                        <span className="w-5 border-t border-dashed" />
                        <Icon name={ready ? "check" : "link"} />
                        <span className="w-5 border-t border-dashed" />
                      </span>
                      <ImMark platform={active.platform} size="setup" />
                    </div>
                    <h2 aria-live="polite" className="text-headline-lg wrap-anywhere">
                      {app ? title : zh`接入${title}`}
                    </h2>
                    {app ? (
                      <div
                        role="status"
                        className="-mt-2 flex flex-wrap items-center justify-center gap-x-2 gap-y-1 text-label-md text-muted-foreground"
                      >
                        <span className="max-w-full truncate" title={name}>
                          {name}
                        </span>
                        {app.name !== name && app.name !== title && (
                          <span className="max-w-full truncate" title={app.name}>
                            · {app.name}
                          </span>
                        )}
                        <span
                          className={cn(
                            "inline-flex items-center gap-1.5",
                            ready ? "text-success" : "text-attention",
                          )}
                        >
                          <i className="size-1.5 rounded-full bg-current" />
                          {states[app.state]}
                        </span>
                        {complete && app.lastReceived && (
                          <p className="w-full">
                            {eventOnly(app.platform) ? "仅接收通知" : "已绑定"} · 最近收件{" "}
                            {formatTime(app.lastReceived)}
                          </p>
                        )}
                      </div>
                    ) : (
                      <p className="-mt-2 text-body-sm text-muted-foreground wrap-anywhere">
                        {eventOnly(active.platform)
                          ? zh`通知将出现在「${name}」的对话里`
                          : zh`发给「${name}」的消息对团队可见`}
                      </p>
                    )}
                  </div>
                  <Progress app={app} platform={active.platform} />
                  {app ? (
                    <Manage key={app.id} app={app} personal={!bot} actions={actions} />
                  ) : bot ? (
                    <Configure
                      target={active}
                      needsPin={!!needsPin}
                      actions={actions}
                      scan={scan}
                      scanError={scanError}
                    />
                  ) : (
                    <FieldHint>该连接已断开</FieldHint>
                  )}
                </div>
              </div>
            </div>
          </DialogContent>
        </Dialog>
      )}
    </Card>
  );
}
