/**
 * 设置页里的「通知」一节（D3，DESIGN.md「设置页的『通知』」）：每个成员为这个浏览器自己打开（要浏览器授权），只存在这个浏览器里。
 * 网页不在前台时，收到群聊提及、引用、任务结果或凭证请求时提醒。默认关闭。
 * 开关的状态来自浏览器（`lib/notify/prefs.ts`），不经 server；界面本身是 `NotificationSettingsView`，设计稿直接给它各种状态。
 */
import { Card } from "#components/ui/card.tsx";
import { Switch } from "#components/ui/switch.tsx";
import {
  disableNotifications,
  enableNotifications,
  type NotifyPrefs,
  useNotifyPrefs,
} from "#lib/notify/prefs.ts";
import { cn } from "#lib/utils.ts";

const HINTS = {
  normal: "网页不在前台时，群里有人 @ 你或回复你、任务结束、有凭证要填时通知你。",
  denied: "浏览器拒绝了通知。到浏览器的网站设置里允许这个网址发通知，再回来打开。",
  unsupported: "这个浏览器现在不能发通知。用 HTTPS 打开网页才能接收通知。",
};

/**
 * 「通知」一节的界面。
 * @param props.prefs 开关和浏览器的情况
 * @param props.onToggle 点了开关。打开时要等浏览器的授权结果，期间开关禁用（`prefs.pending`）
 */
export function NotificationSettingsView({
  prefs,
  onToggle,
}: {
  prefs: NotifyPrefs;
  onToggle: (on: boolean) => void;
}) {
  const blocked = prefs.support === "denied" || prefs.support === "unsupported";
  const hint =
    prefs.support === "denied"
      ? HINTS.denied
      : prefs.support === "unsupported"
        ? HINTS.unsupported
        : HINTS.normal;
  return (
    <section className="space-y-3">
      <h2 className="px-3 text-headline-md">通知</h2>
      <Card className="flex-row items-center gap-4">
        <div className="min-w-0 flex-1 space-y-1">
          <label htmlFor="notify-switch" className="text-label-lg">
            在这个浏览器里接收通知
          </label>
          <p
            className={cn(
              "text-label-sm",
              prefs.support === "denied" ? "text-attention" : "text-muted-foreground",
            )}
          >
            {hint}
          </p>
        </div>
        <Switch
          id="notify-switch"
          checked={prefs.on && !blocked}
          disabled={blocked || prefs.pending}
          onCheckedChange={onToggle}
        />
      </Card>
    </section>
  );
}

/** 「通知」一节，接上这个浏览器里的开关。 */
export function NotificationSettings() {
  const prefs = useNotifyPrefs();
  return (
    <NotificationSettingsView
      prefs={prefs}
      onToggle={(on) => {
        if (!on) return disableNotifications();
        enableNotifications().catch((error: unknown) => console.error("申请通知授权失败：", error));
      }}
    />
  );
}
