/**
 * 设计稿里的「未读和通知」一页（D3）：侧栏在没有未读、有未读（含执行中、离线、没有机器的 Bot 和群聊）时的样子，
 * 以及设置页「通知」一节的几种状态。假数据从设计稿的数据里取，在这里改成要演示的状态，不改 `fixtures.ts`。
 */
import type { ReactNode } from "react";
import { type SidebarBot, Sidebar } from "#components/layout/sidebar.tsx";
import { useDesign } from "./store.ts";
import type { NotifyPrefs } from "#lib/notify/prefs.ts";
import { useNow } from "#lib/use-now.ts";
import { NotificationSettingsView } from "#views/settings/notifications.tsx";

// 有未读的 Bot 和群聊：file-server 空闲、backup 执行中、编辑离线、财务助手没有机器；群聊「每日进度」。
const UNREAD = new Set(["bot-fs-26", "bot-backup-23", "bot-web-10", "bot-fin-30", "g-patrol"]);

function Column({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-label-md text-muted-foreground">{title}</h2>
      {children}
    </section>
  );
}

const PREFS: { title: string; prefs: NotifyPrefs }[] = [
  { title: "还没打开", prefs: { support: "default", on: false, pending: false } },
  { title: "等浏览器的授权", prefs: { support: "default", on: false, pending: true } },
  { title: "已打开", prefs: { support: "granted", on: true, pending: false } },
  { title: "浏览器拒绝了", prefs: { support: "denied", on: false, pending: false } },
  {
    title: "浏览器不支持（HTTP 打开）",
    prefs: { support: "unsupported", on: false, pending: false },
  },
];

/** 「未读和通知」一页。 */
export function DesignReads() {
  const s = useDesign();
  const now = useNow(false);
  const me = s.members.find((m) => m.id === s.meId)!;
  const bots = (withUnread: boolean): SidebarBot[] =>
    s.bots.map((bot) => {
      const chat = s.chats.find((c) => c.id === bot.chatId);
      const running = bot.id === "bot-backup-23" || bot.running;
      return {
        bot: { ...bot, running, ...(bot.id === "bot-fin-30" && { machineId: undefined }) },
        machine:
          bot.id === "bot-fin-30" ? undefined : s.machines.find((m) => m.id === bot.machineId),
        lastAt: chat?.lastMessageAt ?? Date.now() - 3_600_000,
        unread: withUnread && UNREAD.has(bot.id),
      };
    });
  const groups = (withUnread: boolean) =>
    s.chats.flatMap((c) =>
      c.kind === "group" ? [{ ...c, unread: withUnread && UNREAD.has(c.id) }] : [],
    );
  const sidebar = (withUnread: boolean) => (
    <div className="h-[760px] w-72 overflow-hidden rounded-xl border">
      <Sidebar
        bots={bots(withUnread)}
        chats={groups(withUnread)}
        me={me}
        now={now}
        onNewBot={() => {}}
        onNewChat={() => {}}
        onLogout={() => {}}
      />
    </div>
  );
  return (
    <div className="h-full overflow-y-auto">
      <div className="mx-auto flex max-w-page flex-col gap-8 px-4 py-8 md:px-6">
        <h1 className="text-headline-lg">未读和通知</h1>
        <div className="flex flex-wrap gap-6">
          <Column title="没有未读">{sidebar(false)}</Column>
          <Column title="有未读：空闲、执行中、离线、没有机器、群聊">{sidebar(true)}</Column>
        </div>
        <div className="flex max-w-content flex-col gap-4">
          {PREFS.map((item) => (
            <Column key={item.title} title={item.title}>
              <NotificationSettingsView prefs={item.prefs} onToggle={() => {}} />
            </Column>
          ))}
        </div>
      </div>
    </div>
  );
}
