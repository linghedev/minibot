/**
 * 设置页按当前地址显示对应分组。读数据失败时只影响该分组，表单操作由各控件显示结果。
 * 接入模型的状态由页面跟服务器同步，提供方详情和默认模型共用同一份模型目录。
 */
import type { ReactNode } from "react";
import { AvailabilityEditor } from "./availability.tsx";
import {
  availabilityLabels,
  availabilityText,
  useCurrentMembers,
} from "#lib/account/availability.ts";
import type { Availability, Member } from "@minibot/protocol/api";
import { MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { SettingsContent } from "#components/layout/settings-nav.tsx";
import { WorkingDots } from "#components/status.tsx";
import { AccountCard, MemberActions, PasswordCard, type ResetLink } from "./account.tsx";
import { NotificationSettings } from "./notifications.tsx";
import { TeamFields, type TeamSettings } from "./team.tsx";
import { WebFields, type WebFieldsProps } from "./web-tools.tsx";
import { ModelFields, type ModelSettings } from "./models.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardDescription } from "#components/ui/card.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import type { SettingsSection } from "#lib/paths.ts";
import { formatTime } from "#lib/text/format.ts";
import { setTheme, type Theme, useTheme } from "#lib/theme.ts";
import { useAction } from "#lib/use-action.ts";
import { cn } from "#lib/utils.ts";

/**
 * 一个分组要用的数据。取到了是 `data`；没取到时 `error` 是可以直接显示的原因（还在取的时候没有），`onRetry` 重新取。
 */
export type Loaded<T> = { data: T } | { error?: string | undefined; onRetry?: () => void };

function Section<T>({
  title,
  source,
  children,
}: {
  title: string;
  source: Loaded<T>;
  children: (data: T) => ReactNode;
}) {
  if ("data" in source) return children(source.data);
  return (
    <section className="space-y-3">
      <h2 className="px-3 text-headline-md">{title}</h2>
      <Card>
        {source.error ? (
          <div className="flex flex-wrap items-center gap-3">
            <FieldHint error>没取到：{source.error}</FieldHint>
            <Button variant="outline" size="sm" onClick={source.onRetry}>
              重试
            </Button>
          </div>
        ) : (
          <p role="status" className="flex items-center gap-2 text-body-sm text-muted-foreground">
            <WorkingDots className="text-brand" /> 正在读取
          </p>
        )}
      </Card>
    </section>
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
            "h-7 max-md:h-10 cursor-pointer rounded-full px-3 text-label-md font-medium text-muted-foreground",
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

function MemberFields({
  members,
  meId,
  resets,
  invite,
  now,
  onInvite,
  onReset,
  onAvailability,
  onRemove,
}: {
  members: readonly Member[];
  meId: string;
  resets: readonly ResetLink[];
  invite: InviteLink | undefined;
  now: number;
  onInvite: () => Promise<unknown> | void;
  onReset: (memberId: string) => Promise<unknown> | void;
  onAvailability: (value: Availability) => Promise<unknown>;
  onRemove: (memberId: string) => Promise<unknown> | void;
}) {
  const createInvite = useAction(onInvite);
  const current = useCurrentMembers(members);
  const me = current.find((m) => m.id === meId);
  const away = current.filter((m) => m.availability);
  return (
    <>
      {me && <AvailabilityEditor member={me} onSave={onAvailability} />}
      {away.length > 0 && (
        <div className="rounded-md bg-muted p-3 text-body-sm wrap-anywhere">
          <span className="font-medium">暂不方便联系（{away.length}）</span>
          <ul className="mt-1 space-y-1">
            {away.map((m) => (
              <li key={m.id}>
                {m.name} · {availabilityText(m)}
              </li>
            ))}
          </ul>
        </div>
      )}
      <ul className="flex flex-col divide-y">
        {current.map((m) => (
          <li key={m.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-3">
            <MemberAvatar member={m} size={32} />
            <span className="min-w-0 flex-1 max-sm:basis-2/3">
              <span className="flex items-center text-label-lg">
                <span className="truncate">{m.name}</span>
                <span
                  className={cn(
                    "ml-2 shrink-0 text-label-sm",
                    m.availability ? "text-attention" : "text-muted-foreground",
                  )}
                >
                  {availabilityLabels[m.availability?.status ?? "available"]}
                </span>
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
 * 修改回调返回 Promise 时，等它结束之前对应的控件不可用，被拒绝时在控件旁边显示原因。
 * @param props.me 当前登录的成员，成员列表里自己那一行没有「生成重置链接」和「移除」
 * @param props.resets 这一页上生成过的重置链接，每个成员最多一条（最新的）
 * @param props.invite 已经生成的邀请；没有时只显示「生成邀请链接」按钮
 * @param props.now 显示邀请失效时间用的当前时刻
 * @param props.section 当前分组。模型提供方和通用页都可以直接添加提供方。
 */
export function SettingsView({
  im,
  section,
  models,
  web,
  team,
  members,
  me,
  resets,
  invite,
  now,
  onTimezone,
  onInvite,
  onLogout,
  onChangePassword,
  onReset,
  onAvailability,
  onRemove,
}: {
  section: SettingsSection;
  im?: React.ReactNode;
  models: Loaded<ModelSettings>;
  web: Loaded<WebFieldsProps>;
  team: Loaded<TeamSettings>;
  members: Loaded<readonly Member[]>;
  me: Member;
  resets: readonly ResetLink[];
  invite: InviteLink | undefined;
  now: number;
  onTimezone: (timezone: string) => Promise<unknown> | void;
  onInvite: () => Promise<unknown> | void;
  onLogout: () => Promise<unknown> | void;
  onChangePassword: (body: { current: string; password: string }) => Promise<unknown> | void;
  onReset: (memberId: string) => Promise<unknown> | void;
  onAvailability: (value: Availability) => Promise<unknown>;
  onRemove: (memberId: string) => Promise<unknown> | void;
}) {
  return (
    <SettingsContent section={section}>
      {(section === "general" || section === "models") && (
        <Section title="模型" source={models}>
          {(data) => <ModelFields {...data} overview={section === "general"} />}
        </Section>
      )}
      {section === "general" && (
        <>
          <section className="space-y-3">
            <h2 className="px-3 text-headline-md">外观</h2>
            <Card className="flex-row flex-wrap items-center justify-between">
              <span className="text-label-lg">主题</span>
              <ThemePicker />
            </Card>
          </section>
          <NotificationSettings />
        </>
      )}
      {section === "web" && (
        <Section title="网页搜索与获取" source={web}>
          {(data) => <WebFields {...data} />}
        </Section>
      )}
      {section === "team" && (
        <Section title="团队配置" source={team}>
          {(data) => <TeamFields {...data} onTimezone={onTimezone} />}
        </Section>
      )}
      {section === "members" && (
        <Section title="成员与邀请" source={members}>
          {(data) => (
            <section className="space-y-3">
              <h2 className="px-3 text-headline-md">团队成员</h2>
              <Card>
                <CardDescription>
                  成员共享 Bot 和对话。只有设备所有者能审批请求、管理授权。
                </CardDescription>
                <MemberFields
                  members={data}
                  meId={me.id}
                  resets={resets}
                  invite={invite}
                  now={now}
                  onInvite={onInvite}
                  onReset={onReset}
                  onAvailability={onAvailability}
                  onRemove={onRemove}
                />
              </Card>
            </section>
          )}
        </Section>
      )}
      {section === "account" && (
        <>
          <AccountCard me={me} onLogout={onLogout} />
          {im}
          <PasswordCard onChange={onChangePassword} />
        </>
      )}
    </SettingsContent>
  );
}
