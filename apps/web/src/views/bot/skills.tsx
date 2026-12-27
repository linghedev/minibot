/**
 * Bot 详情里「自己的技能」一节（D4）：列出这个 Bot 自己的技能（名称和说明），点一行进团队设置里的详情，标题旁链接到团队设置的「技能」。
 * 只读，没有新建、导入、删除。
 *
 * 这一节只接收数据：技能列表由 Bot 页（`pages/bot.tsx`）取好、只留这个 Bot 自己的再交进来。
 */
import { StartActions } from "#components/chat/start-actions.tsx";
import type { Bot, Skill } from "@minibot/protocol/api";
import { Link } from "react-router";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { usePaths } from "#lib/paths.ts";

/** 「自己的技能」一节要显示的：这个 Bot 自己的技能，还没取到时没有 `list`；没取到时 `error` 是原因。 */
export type OwnSkills = {
  list?: readonly Skill[] | undefined;
  error?: string | undefined;
  onRetry?: () => void;
};

/** 「自己的技能」一节。 */
export function BotSkillsSection({ bot, list, error, onRetry }: OwnSkills & { bot: Bot }) {
  const paths = usePaths();
  return (
    <Card>
      <CardHeader>
        <CardTitle>自己的技能</CardTitle>
        <Link to={paths.team("skills")} className="ml-auto text-label-md text-brand">
          查看全部技能
        </Link>
      </CardHeader>
      {error ? (
        <div
          role="alert"
          className="flex flex-wrap items-center gap-2 text-body-sm text-destructive"
        >
          没有取到技能：{error}
          {onRetry && (
            <Button variant="outline" size="sm" onClick={onRetry}>
              重试
            </Button>
          )}
        </div>
      ) : !list ? (
        <p className="text-body-sm text-muted-foreground">正在读取</p>
      ) : list.length === 0 ? (
        <div className="text-body-sm text-muted-foreground">
          它还没有自己的技能。
          <StartActions kind="skills" bot={bot} />
        </div>
      ) : (
        <ul className="-mx-2 flex flex-col">
          {list.map((skill) => (
            <li key={skill.id}>
              <Link
                to={paths.skill(skill.id)}
                className="flex min-w-0 items-center gap-2 rounded-lg px-2 py-1.5 hover:bg-accent"
              >
                <Icon name="skill" className="shrink-0 text-muted-foreground" />
                <span
                  title={skill.name}
                  className="max-w-1/2 shrink-0 truncate font-mono text-mono-md"
                >
                  {skill.name}
                </span>
                <span className="min-w-0 truncate text-body-sm text-muted-foreground">
                  {skill.description}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </Card>
  );
}
