/** 侧栏和群聊顶栏共用的头像。先排两位成员和两位 Bot，人数不足的一方由另一方补齐。 */
import type { Member } from "@minibot/protocol/api";
import { BotAvatar, MemberAvatar } from "#components/graphics/bot-avatar.tsx";
import { cn } from "#lib/utils.ts";

/** 空群用群名首字。只有一位时放大头像，避免留下多余的空位。 */
export function GroupAvatar({
  name,
  people,
  bots,
}: {
  name: string;
  people: readonly Member[];
  bots: readonly { id: string }[];
}) {
  const members = people.slice(0, Math.max(2, 4 - bots.length));
  const robots = bots.slice(0, 4 - members.length);
  const count = members.length + robots.length;
  const size = count === 1 ? 32 : count === 2 ? 22 : 18;
  const slots = [
    ...members.map((person) => (
      <MemberAvatar
        key={`member-${person.id}`}
        member={person}
        size={size}
        className={cn(count > 1 && "text-label-sm")}
      />
    )),
    ...robots.map((bot) => <BotAvatar key={`bot-${bot.id}`} id={bot.id} size={size} />),
  ];
  return (
    <span
      aria-hidden="true"
      className={cn(
        "relative flex size-9 shrink-0 flex-wrap items-center justify-center",
        count === 2 &&
          "[&>*:first-child]:absolute [&>*:first-child]:top-0 [&>*:first-child]:left-0 [&>*:last-child]:absolute [&>*:last-child]:right-0 [&>*:last-child]:bottom-0",
        !count && "rounded-md bg-muted text-title text-muted-foreground",
      )}
    >
      {count ? slots : [...name][0]}
    </span>
  );
}
