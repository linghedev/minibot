/**
 * 设置页：模型（PRD M-3、M-5）、团队的默认时区和加入密钥（R-3、D-5）、成员与邀请（A-1）、修改密码、浏览器通知（D3，在 `notifications.tsx`）、外观。
 * 改密码、重置链接、移除成员、更换加入密钥这几块的界面在 `account.tsx`。
 * 接入模型的弹窗由外层控制（它要和 server 来回传 pi 的提问），这里只交出「要接入哪个 provider」。
 * 其余的修改（默认模型、时区、退出 provider、生成邀请）交给外层去请求，结果在各自的控件旁原地显示。
 * 模型、团队、成员三个分组的数据来自不同的接口，各自显示加载中和没取到：一个取不到不影响另外两个。
 */
import { type ReactNode, useState } from "react";
import { MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { Page } from "#components/layout/layout.tsx";
import { ModelSelect } from "#components/models/model-select.tsx";
import {
  ProviderList,
  ProviderMeta,
  ProviderRows,
  ServerOnlyHint,
} from "#components/models/provider-list.tsx";
import { WorkingDots } from "#components/status.tsx";
import { JoinKeyRotate, MemberActions, PasswordCard, type ResetLink } from "./account.tsx";
import { NotificationSettings } from "./notifications.tsx";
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
import { Card, CardDescription, CardTitle } from "#components/ui/card.tsx";
import { FieldHint, Label } from "#components/ui/input.tsx";
import { TimezonePicker } from "#components/timezone-picker.tsx";
import { formatFileSize } from "#lib/files/files.ts";
import { formatTime } from "#lib/text/format.ts";
import { disconnectImpact } from "#lib/settings/providers.ts";
import { setTheme, type Theme, useTheme } from "#lib/theme.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";
import type { Bot, Member, Provider } from "@minibot/protocol/api";
import { zh } from "#lib/text/spacing.ts";

/**
 * 一个分组要用的数据。取到了是 `data`；没取到时 `error` 是可以直接显示的原因（还在取的时候没有），`onRetry` 重新取。
 */
export type Loaded<T> = { data: T } | { error?: string | undefined; onRetry?: () => void };

function Section<T>({
  title,
  description,
  source,
  children,
}: {
  title: string;
  description?: string;
  source: Loaded<T>;
  children: (data: T) => ReactNode;
}) {
  return (
    <Card className="gap-4">
      <div className="space-y-1">
        <CardTitle>{title}</CardTitle>
        {description && <CardDescription>{description}</CardDescription>}
      </div>
      {"data" in source ? (
        children(source.data)
      ) : source.error ? (
        <div className="flex flex-wrap items-center gap-3">
          <FieldHint error>没取到：{source.error}</FieldHint>
          <Button variant="outline" size="sm" onClick={source.onRetry}>
            重试
          </Button>
        </div>
      ) : (
        <p className="flex items-center gap-2 text-body-sm text-muted-foreground">
          <WorkingDots className="text-brand" /> 正在读取
        </p>
      )}
    </Card>
  );
}

const THEMES: { value: Theme; label: string }[] = [
  { value: "system", label: "跟随系统" },
  { value: "light", label: "浅色" },
  { value: "dark", label: "深色" },
];

/** 外观切换：跟随系统、浅色、深色。选择存在这台电脑的浏览器里。 */
export function ThemePicker() {
  const theme = useTheme();
  return (
    <div
      role="radiogroup"
      aria-label="外观"
      className="inline-flex gap-0.5 rounded-full bg-muted p-0.75"
    >
      {THEMES.map((t) => (
        <button
          key={t.value}
          type="button"
          role="radio"
          aria-checked={theme === t.value}
          onClick={() => setTheme(t.value)}
          className={cn(
            "h-7 cursor-pointer rounded-full px-3 text-label-md font-medium text-muted-foreground",
            theme === t.value && "bg-card text-foreground ring-1 ring-border",
          )}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

/** 已经生成的一条邀请：完整的链接和它失效的时间。 */
export type InviteLink = { link: string; expiresAt: number };

// 退出确认里的说明：凭证会被删掉，以及这次退出实际影响到的默认模型和 Bot（PRD M-5）。
function DisconnectEffects({
  provider,
  defaultModel,
  bots,
}: {
  provider: Provider;
  defaultModel: string | undefined;
  bots: readonly Pick<Bot, "id" | "name" | "model">[];
}) {
  const impact = disconnectImpact(provider, defaultModel, bots);
  return (
    <>
      <AlertDialogDescription>
        server 上它的凭证会被删除，之后要用它的模型需要重新接入。
      </AlertDialogDescription>
      {impact.defaultModel && (
        <AlertDialogDescription>
          默认模型 <span className="font-mono">{impact.defaultModel}</span>{" "}
          是它的，会被清空。重新选一个之前，没有单独选模型的 Bot 都调用不了模型。
        </AlertDialogDescription>
      )}
      {impact.bots.length > 0 && (
        <AlertDialogDescription>
          {impact.bots.map((b) => `「${b.name}」`).join("、")}
          单独选了它的模型，退出后调用不了模型，要在 Bot 的「设置」里换一个。
        </AlertDialogDescription>
      )}
      {!impact.defaultModel && impact.bots.length === 0 && (
        <AlertDialogDescription>默认模型和各个 Bot 都没有用它的模型。</AlertDialogDescription>
      )}
    </>
  );
}

function ProviderRow({
  provider,
  defaultModel,
  bots,
  onConnect,
  onDisconnect,
}: {
  provider: Provider;
  defaultModel: string | undefined;
  bots: readonly Pick<Bot, "id" | "name" | "model">[];
  onConnect: () => void;
  onDisconnect: () => Promise<unknown> | void;
}) {
  const [confirming, setConfirming] = useState(false);
  const disconnect = useAction(onDisconnect);
  return (
    <>
      <span className="min-w-0 flex-1">
        <span className="flex flex-wrap items-center gap-2 text-label-lg">
          {provider.name}
          {provider.connected && (
            <Badge variant="success">
              <i className="size-1.5 rounded-full bg-current" />
              已接入
            </Badge>
          )}
          {defaultModel?.startsWith(`${provider.id}/`) && <Badge variant="outline">默认模型</Badge>}
        </span>
        <ProviderMeta provider={provider} />
      </span>
      {provider.connected ? (
        <Button
          variant="destructive"
          size="sm"
          aria-label={zh`退出${provider.name}`}
          onClick={() => setConfirming(true)}
        >
          退出
        </Button>
      ) : provider.auth.length > 0 ? (
        <Button
          variant="outline"
          size="sm"
          aria-label={zh`接入${provider.name}`}
          onClick={onConnect}
        >
          接入
        </Button>
      ) : (
        <ServerOnlyHint />
      )}
      <AlertDialog
        open={confirming}
        onOpenChange={(open) => {
          setConfirming(open);
          disconnect.reset();
        }}
      >
        <AlertDialogContent>
          <AlertDialogTitle>退出「{provider.name}」？</AlertDialogTitle>
          <DisconnectEffects provider={provider} defaultModel={defaultModel} bots={bots} />
          {disconnect.error && <FieldHint error>没有退出：{disconnect.error}</FieldHint>}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={disconnect.pending}
              onClick={(e) => {
                // 等结果出来再关：失败时原因要显示在这个弹窗里。
                e.preventDefault();
                void disconnect.run().then((ok) => ok && setConfirming(false));
              }}
            >
              退出
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}

/** 「模型」分组的数据。`bots` 用来在退出 provider 前说明哪些 Bot 正在用它的模型。 */
export type ModelSettings = {
  providers: readonly Provider[];
  defaultModel: string | undefined;
  bots: readonly Pick<Bot, "id" | "name" | "model">[];
};

/**
 * 「团队」分组的数据。`timezones` 是可以选的时区（IANA 时区名），要包含当前的 `timezone`；`commonTimezones` 排在最前面；
 * `joinKeyFromEnv` 为真时加入密钥来自 server 的环境变量，不能更换。`fileBytes` 是成果和附件一共占多少字节（PRD F-1），还没取到时没有。
 */
export type TeamSettings = {
  timezone: string;
  timezones: readonly string[];
  commonTimezones: readonly string[];
  joinKey: string;
  joinKeyFromEnv: boolean;
  fileBytes?: number | undefined;
};

function ModelFields({
  providers,
  defaultModel,
  bots,
  onConnect,
  onDisconnect,
  onDefaultModel,
}: ModelSettings & {
  onConnect: (providerId: string) => void;
  onDisconnect: (providerId: string) => Promise<unknown> | void;
  onDefaultModel: (model: string) => Promise<unknown> | void;
}) {
  const connected = providers.filter((p) => p.connected);
  const unconnected = providers.filter((p) => !p.connected);
  const connectable = providers.some((p) => p.auth.length > 0);
  const anyConnected = connected.length > 0;
  const [showAvailable, setShowAvailable] = useState(false);
  const setModel = useAction(onDefaultModel);
  const row = (p: Provider) => (
    <ProviderRow
      provider={p}
      defaultModel={defaultModel}
      bots={bots}
      onConnect={() => onConnect(p.id)}
      onDisconnect={() => onDisconnect(p.id)}
    />
  );
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="default-model">默认模型</Label>
        {anyConnected ? (
          <ModelSelect
            id="default-model"
            providers={providers}
            value={defaultModel}
            disabled={setModel.pending}
            onChange={(m) => m && void setModel.run(m)}
          />
        ) : (
          <FieldHint>
            {connectable
              ? "先在下面接入一个 provider。"
              : "server 上没有可以在网页里接入的 provider。用环境变量或 models.json 配置后重启 server。"}
          </FieldHint>
        )}
        {setModel.error ? (
          <FieldHint error>没有改成：{setModel.error}</FieldHint>
        ) : anyConnected && !defaultModel ? (
          <FieldHint error>还没有选。没有单独选模型的 Bot 现在调用不了模型。</FieldHint>
        ) : null}
      </div>
      {providers.length === 0 ? (
        <p className="text-body-sm text-muted-foreground">
          server 没有列出任何 provider。确认 server 是最新的版本。
        </p>
      ) : anyConnected ? (
        <div className="flex flex-col gap-2">
          <ProviderRows providers={connected}>{row}</ProviderRows>
          {unconnected.length > 0 && (
            <>
              <button
                type="button"
                aria-expanded={showAvailable}
                onClick={() => setShowAvailable(!showAvailable)}
                className="flex w-full cursor-pointer items-center justify-between gap-2 rounded-lg border px-3 py-2.5 text-left text-label-md font-medium hover:bg-accent"
              >
                <span className="flex items-center gap-2">
                  <Icon name="plus" className="text-muted-foreground" />
                  接入其他 provider
                </span>
                <Icon
                  name={showAvailable ? "chevron-down" : "chevron-right"}
                  className="text-muted-foreground"
                />
              </button>
              {showAvailable && <ProviderList providers={unconnected}>{row}</ProviderList>}
            </>
          )}
        </div>
      ) : (
        <ProviderList providers={providers}>{row}</ProviderList>
      )}
    </>
  );
}

function TeamFields({
  timezone,
  timezones,
  commonTimezones,
  joinKey,
  joinKeyFromEnv,
  fileBytes,
  onTimezone,
  onRotateJoinKey,
}: TeamSettings & {
  onTimezone: (timezone: string) => Promise<unknown> | void;
  onRotateJoinKey: () => Promise<unknown> | void;
}) {
  const setTimezone = useAction(onTimezone);
  return (
    <>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="timezone">例行任务的默认时区</Label>
        <TimezonePicker
          id="timezone"
          className="md:w-80"
          value={timezone}
          timezones={timezones}
          common={commonTimezones}
          disabled={setTimezone.pending}
          onChange={(tz) => void setTimezone.run(tz)}
        />
        {setTimezone.error && <FieldHint error>没有改成：{setTimezone.error}</FieldHint>}
      </div>
      <div className="flex flex-col gap-1.5">
        <span className="text-label-md text-muted-foreground">加入密钥</span>
        <CopyField value={joinKey} />
        <FieldHint>拿到它的机器都能加入，不要发到公开的地方。</FieldHint>
        <JoinKeyRotate fromEnv={joinKeyFromEnv} onRotate={onRotateJoinKey} />
      </div>
      {fileBytes !== undefined && (
        <p className="text-body-sm text-muted-foreground">
          成果和附件一共 {formatFileSize(fileBytes)}，存在 server 的数据目录{" "}
          <code className="font-mono text-mono-sm">files/</code> 下。
        </p>
      )}
    </>
  );
}

function MemberFields({
  members,
  meId,
  resets,
  invite,
  now,
  onInvite,
  onReset,
  onRemove,
}: {
  members: readonly Member[];
  meId: string;
  resets: readonly ResetLink[];
  invite: InviteLink | undefined;
  now: number;
  onInvite: () => Promise<unknown> | void;
  onReset: (memberId: string) => Promise<unknown> | void;
  onRemove: (memberId: string) => Promise<unknown> | void;
}) {
  const createInvite = useAction(onInvite);
  return (
    <>
      <ul className="flex flex-col gap-1">
        {members.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-1">
            <MemberAvatar name={m.name} size={32} />
            <span className="min-w-0 flex-1">
              <span className="block truncate text-label-lg">
                {m.name}
                {m.id === meId && <span className="text-muted-foreground">（你）</span>}
              </span>
              <span className="block truncate text-label-sm text-muted-foreground">{m.email}</span>
            </span>
            {m.id !== meId && (
              <MemberActions
                member={m}
                reset={resets.find((r) => r.memberId === m.id)}
                now={now}
                onReset={() => onReset(m.id)}
                onRemove={() => onRemove(m.id)}
              />
            )}
          </li>
        ))}
      </ul>
      {invite && (
        <div className="flex flex-col gap-1.5">
          <span className="text-label-md text-muted-foreground">邀请链接</span>
          <CopyField value={invite.link} label="复制链接" />
          <FieldHint>
            {formatTime(invite.expiresAt, now)} 前有效，只能用一次；离开这一页后不能再查看。
          </FieldHint>
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <Button
          variant="outline"
          disabled={createInvite.pending}
          onClick={() => void createInvite.run()}
        >
          {invite ? "再生成一条" : "生成邀请链接"}
        </Button>
        {createInvite.error && <FieldHint error>没有生成：{createInvite.error}</FieldHint>}
      </div>
    </>
  );
}

/**
 * 修改类的回调（`onDisconnect`、`onDefaultModel`、`onTimezone`、`onInvite`、`onChangePassword`、`onReset`、`onRemove`、
 * `onRotateJoinKey`）返回 Promise 时，等它结束之前对应的控件不可用，被拒绝时在控件旁边显示它的原因。
 * @param props.meId 当前登录的成员：成员列表里自己那一行没有「生成重置链接」和「移除」
 * @param props.resets 这一页上生成过的重置链接，每个成员最多一条（最新的）
 * @param props.invite 已经生成的邀请；没有时只显示「生成邀请链接」按钮
 * @param props.now 显示邀请失效时间用的当前时刻
 * @param props.onConnect 要接入某个 provider，参数是 provider id；外层打开接入弹窗
 */
export function SettingsView({
  models,
  team,
  members,
  meId,
  resets,
  invite,
  now,
  onConnect,
  onDisconnect,
  onDefaultModel,
  onTimezone,
  onInvite,
  onChangePassword,
  onReset,
  onRemove,
  onRotateJoinKey,
}: {
  models: Loaded<ModelSettings>;
  team: Loaded<TeamSettings>;
  members: Loaded<readonly Member[]>;
  meId: string;
  resets: readonly ResetLink[];
  invite: InviteLink | undefined;
  now: number;
  onConnect: (providerId: string) => void;
  onDisconnect: (providerId: string) => Promise<unknown> | void;
  onDefaultModel: (model: string) => Promise<unknown> | void;
  onTimezone: (timezone: string) => Promise<unknown> | void;
  onInvite: () => Promise<unknown> | void;
  onChangePassword: (body: { current: string; password: string }) => Promise<unknown> | void;
  onReset: (memberId: string) => Promise<unknown> | void;
  onRemove: (memberId: string) => Promise<unknown> | void;
  onRotateJoinKey: () => Promise<unknown> | void;
}) {
  return (
    <Page narrow title="设置">
      <Section title="模型" source={models}>
        {(data) => (
          <ModelFields
            {...data}
            onConnect={onConnect}
            onDisconnect={onDisconnect}
            onDefaultModel={onDefaultModel}
          />
        )}
      </Section>

      <Section title="团队" source={team}>
        {(data) => (
          <TeamFields {...data} onTimezone={onTimezone} onRotateJoinKey={onRotateJoinKey} />
        )}
      </Section>

      <Section title="成员" description="所有成员权限相同，都可以管理机器和 Bot。" source={members}>
        {(data) => (
          <MemberFields
            members={data}
            meId={meId}
            resets={resets}
            invite={invite}
            now={now}
            onInvite={onInvite}
            onReset={onReset}
            onRemove={onRemove}
          />
        )}
      </Section>

      <PasswordCard onChange={onChangePassword} />

      <Card className="gap-4">
        <div className="space-y-1">
          <CardTitle>外观</CardTitle>
          <CardDescription>只影响这台电脑上的这个浏览器。</CardDescription>
        </div>
        <ThemePicker />
      </Card>

      <NotificationSettings />
    </Page>
  );
}
