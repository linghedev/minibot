/**
 * Bot 详情展示工作环境状态。职责和记忆来自 Bot，自有技能和连接由页面按归属筛选。
 */
import { useState } from "react";
import { updateBotBodySchema } from "@minibot/protocol/api";
import { Textarea, FieldHint } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import { StartActions } from "#components/chat/start-actions.tsx";
import { Link } from "react-router";
import { WorkspaceStatus } from "#components/bots/workspace-status.tsx";
import { Button } from "#components/ui/button.tsx";
import { usePaths } from "#lib/paths.ts";
import type { Bot, Machine } from "@minibot/protocol/api";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Markdown } from "#components/markdown.tsx";
import { Card, CardHeader, CardTitle } from "#components/ui/card.tsx";
import { workspaceMood, workspaceProblem } from "#lib/bots/workspace.ts";
import { formatTime } from "#lib/text/format.ts";
import { BotConnectionsSection, type OwnConnections } from "./connections.tsx";
import { BotSkillsSection, type OwnSkills } from "./skills.tsx";

/** 详情面板首页。记忆按 Markdown 显示，成员填写的职责说明保留原文。 */
export function BotDetailsView({
  bot,
  onSaveMemory,
  machine,
  now,
  skills,
  connections,
}: {
  bot: Bot;
  onSaveMemory: (memory: string) => Promise<unknown>;
  machine?: Machine | undefined;
  now: number;
  skills: OwnSkills;
  connections: OwnConnections;
}) {
  const paths = usePaths();
  const [draft, setDraft] = useState<string>();
  const save = useAction(async (memory: string) => {
    const problem = schemaProblem(updateBotBodySchema, { memory });
    if (problem) throw new Error(problem);
    await onSaveMemory(memory);
    setDraft(undefined);
  });
  const problem = workspaceProblem(bot);
  return (
    <div className="flex flex-col gap-4">
      <section className="flex flex-col items-center gap-2 px-2 py-3 text-center">
        <BotAvatar id={bot.id} size={56} mood={workspaceMood(bot)} />
        <h2 className="text-headline-md">{bot.name}</h2>
        <WorkspaceStatus bot={bot} machine={machine} />
        {problem && <p className="text-body-sm text-muted-foreground">{problem}</p>}
        <Button variant="ghost" size="sm" asChild>
          <Link to={paths.botSettings(bot.id, "machine")}>高级设置</Link>
        </Button>
        <p className="text-body-sm whitespace-pre-wrap text-muted-foreground">
          {bot.prompt.trim() || "还没有填写职责说明。"}
        </p>
      </section>
      <Card>
        <CardHeader>
          <CardTitle>Bot 记忆</CardTitle>
          {bot.memoryUpdatedAt && (
            <span className="ml-auto text-label-sm text-muted-foreground">
              更新于 {formatTime(bot.memoryUpdatedAt, now)}
            </span>
          )}
          {draft === undefined && (
            <Button
              size="sm"
              variant="ghost"
              disabled={bot.running}
              onClick={() => {
                save.reset();
                setDraft(bot.memory);
              }}
            >
              编辑
            </Button>
          )}
        </CardHeader>
        {bot.running && <FieldHint>任务结束后可以编辑记忆。</FieldHint>}
        {draft !== undefined ? (
          <>
            <Textarea
              aria-label="Bot 记忆"
              className="max-h-96"
              value={draft}
              disabled={save.pending}
              onChange={(e) => setDraft(e.target.value)}
              placeholder="用 Markdown 记录偏好和约定"
            />
            {save.error && <FieldHint error>{save.error}</FieldHint>}
            <div className="flex justify-end gap-2">
              <Button variant="outline" disabled={save.pending} onClick={() => setDraft(undefined)}>
                取消
              </Button>
              <Button disabled={save.pending || bot.running} onClick={() => void save.run(draft)}>
                {save.pending ? "正在保存…" : "保存记忆"}
              </Button>
            </div>
          </>
        ) : bot.memory.trim() ? (
          <Markdown text={bot.memory} />
        ) : (
          <div className="text-body-sm text-muted-foreground">
            它还没有记下任何东西。
            <StartActions kind="memory" bot={bot} />
          </div>
        )}
      </Card>
      <BotSkillsSection bot={bot} {...skills} />
      <BotConnectionsSection bot={bot} {...connections} />
    </div>
  );
}
