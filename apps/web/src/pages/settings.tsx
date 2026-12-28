/**
 * 设置页：接入模型、选默认模型、默认时区、成员和邀请、重置链接和移除成员、修改密码
 * （PRD M-3、M-5、R-3、D-5、A-1、A-2）。
 */
import { defaultWebSettings } from "@minibot/protocol/api";
import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { useState } from "react";
import { errorText } from "#lib/errors.ts";
import { paths, type SettingsSection } from "#lib/paths.ts";
import { fileQueries } from "#lib/files/queries.ts";
import {
  accountQueries,
  useChangePassword,
  useCreateInvite,
  useCreateReset,
  useLogout,
  useUpdateAvailability,
  useRemoveMember,
} from "#lib/account/queries.ts";
import {
  settingsQueries,
  useDisconnectProvider,
  useUpdateSettings,
} from "#lib/settings/queries.ts";
import { botQueries } from "#lib/bots/queries.ts";
import { commonTimezones } from "#lib/text/timezones.ts";
import { useModelLogin } from "#lib/settings/use-model-login.ts";
import { useNow } from "#lib/use-now.ts";
import type { ResetLink } from "#views/settings/account.tsx";
import { ImPanel } from "./im.tsx";
import { SettingsView } from "#views/settings/settings.tsx";

// 浏览器认识的全部 IANA 时区名。有的浏览器不列 UTC，补上。
const TIMEZONES = [...new Set(["UTC", ...Intl.supportedValuesOf("timeZone")])];
const BROWSER_TIMEZONE = Intl.DateTimeFormat().resolvedOptions().timeZone;

// 一个分组依赖的请求里有没取到的：交给界面显示原因和「重试」。都还在取时没有原因。
function waiting(...queries: UseQueryResult[]) {
  const failed = queries.find((q) => q.isError);
  return {
    error: failed && errorText(failed.error),
    onRetry: () => {
      for (const q of queries) if (q.isError) void q.refetch();
    },
  };
}

/** 设置页。邀请链接和重置链接由网页用当前地址拼，只在生成它的这一页上看得到。 */
export function SettingsPage({ section }: { section: SettingsSection }) {
  const now = useNow(false);
  const withModels = section === "general" || section === "models";
  const settings = useQuery({
    ...settingsQueries.settings(),
    enabled: withModels || section === "team" || section === "web",
  });
  const providers = useQuery({ ...settingsQueries.providers(), enabled: withModels });
  const members = useQuery({ ...accountQueries.members(), enabled: section === "members" });
  const bots = useQuery({
    ...botQueries.list(),
    enabled: section === "models" || section === "account",
  });
  const update = useUpdateSettings();
  const disconnect = useDisconnectProvider();
  const invite = useCreateInvite();
  const session = useQuery(accountQueries.session());
  const logout = useLogout();
  const changePassword = useChangePassword();
  const createReset = useCreateReset();
  const availability = useUpdateAvailability();
  const removeMember = useRemoveMember();
  // 每个成员只留最新生成的那一条：之前的已经被 server 作废了。
  const [resets, setResets] = useState<ResetLink[]>([]);
  const login = useModelLogin(providers.data);
  const timezone = settings.data?.timezone;
  const usage = useQuery({ ...fileQueries.usage(), enabled: section === "team" });
  if (session.data?.state !== "signedIn") return null;
  return (
    <SettingsView
      im={<ImPanel bots={bots.data} />}
      section={section}
      web={
        settings.data
          ? {
              data: {
                value: settings.data.web ?? defaultWebSettings,
                onSave: async (web) => {
                  try {
                    await update.mutateAsync({ web });
                  } finally {
                    update.reset();
                  }
                },
              },
            }
          : waiting(settings)
      }
      models={
        settings.data && providers.data && (section !== "models" || bots.data)
          ? {
              data: {
                providers: providers.data,
                defaultModel: settings.data.defaultModel,
                bots: bots.data ?? [],
                updatedAt: providers.dataUpdatedAt,
                login,
                onRefresh: () =>
                  Promise.all([
                    providers.refetch({ throwOnError: true }),
                    settings.refetch({ throwOnError: true }),
                    bots.refetch({ throwOnError: true }),
                  ]),
                onDisconnect: (providerId) => disconnect.mutateAsync(providerId),
                onDefaultModel: (defaultModel) => update.mutateAsync({ defaultModel }),
              },
            }
          : waiting(settings, providers, ...(section === "models" ? [bots] : []))
      }
      team={
        settings.data && timezone
          ? {
              data: {
                timezone,
                // server 上存的时区这个浏览器不一定认识，不在列表里时补上，否则下拉框显示不出当前值。
                timezones: TIMEZONES.includes(timezone) ? TIMEZONES : [timezone, ...TIMEZONES],
                commonTimezones: commonTimezones(timezone, BROWSER_TIMEZONE),
                fileBytes: usage.data?.bytes,
              },
            }
          : waiting(settings)
      }
      members={members.data ? { data: members.data } : waiting(members)}
      me={session.data.member}
      resets={resets}
      invite={
        invite.data && {
          link: location.origin + paths("").invite(invite.data.token),
          expiresAt: invite.data.expiresAt,
        }
      }
      now={now}
      onTimezone={(tz) => update.mutateAsync({ timezone: tz })}
      onInvite={() => invite.mutateAsync()}
      onLogout={() => logout.mutateAsync()}
      onChangePassword={(body) => changePassword.mutateAsync(body)}
      onReset={async (memberId) => {
        const reset = await createReset.mutateAsync(memberId);
        const link = location.origin + paths("").reset(reset.token);
        setResets((all) => [
          ...all.filter((r) => r.memberId !== memberId),
          { memberId, link, expiresAt: reset.expiresAt },
        ]);
      }}
      onAvailability={availability.mutateAsync}
      onRemove={(memberId) => removeMember.mutateAsync(memberId)}
    />
  );
}
