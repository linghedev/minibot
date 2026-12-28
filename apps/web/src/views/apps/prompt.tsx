/**
 * 应用入口复用对话输入框和附件上传。发送的只是需求，Bot 完成构建后才有应用记录。
 * 这里单独保存输入，不能覆盖同一个 Bot 在对话页还没发出的草稿。
 */
import { sendMessageBodySchema, type Bot, type SendMessageBody } from "@minibot/protocol/api";
import { useEffect, useState, useSyncExternalStore } from "react";
import { Link } from "react-router";
import { Composer } from "#components/chat/composer.tsx";
import { useChatEntry } from "#components/chat/session.tsx";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { workspaceProblem, workspaceStatus, WORKSPACE_LABELS } from "#lib/bots/workspace.ts";
import { createDraft } from "#lib/chats/draft.ts";
import { schemaProblem } from "#lib/form.ts";
import { usePaths } from "#lib/paths.ts";

const examples = [
  [
    "活动报名",
    "做一个团队活动报名页，限 20 人。满员后按顺序候补，退出时自动递补。我还想直接问你报名情况。",
  ],
  [
    "设备借还",
    "做一个设备借还台，能登记设备、借用人和归还日期。把逾期设备排在前面，我可以让你查谁还没还。",
  ],
  [
    "排班日历",
    "做一个值班日历，每人能认领空班、申请换班。每周日到周六排成一行，手机上先显示今天谁值班。",
  ],
] as const;

/** 示例只填入输入框，成员仍可以修改需求、加参考图或换一个 Bot。 */
export function AppPrompt({
  onAsk,
  empty,
}: {
  onAsk: (bot: Bot, body: SendMessageBody) => Promise<void>;
  empty: boolean;
}) {
  const { bots, upload, onNewBot } = useChatEntry();
  const paths = usePaths();
  const [chosen, choose] = useState("");
  const [draft] = useState(() => createDraft());
  useEffect(() => draft.dispose, [draft]);
  const { pending, value } = useSyncExternalStore(draft.subscribe, draft.snapshot);
  const bot =
    bots?.find((b) => b.id === chosen) ??
    bots?.find((b) => workspaceStatus(b) === "ready") ??
    bots?.[0];
  if (!bots)
    return (
      <p className="text-body-sm text-muted-foreground" role="status">
        正在读取 Bot
      </p>
    );
  if (!bot)
    return (
      <div className="flex flex-wrap items-center gap-3">
        <p className="text-body-md">添加 Bot 后，就能在对话里做应用。</p>
        <Button onClick={onNewBot}>新建 Bot</Button>
      </div>
    );
  const problem = workspaceProblem(bot);
  return (
    <section
      aria-label="交给 Bot 开发"
      data-drop-zone
      className={
        "relative flex flex-col gap-3 " +
        (empty ? "mx-auto w-full max-w-content pt-10 md:pt-24" : "")
      }
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className={empty ? "text-headline-lg" : "text-title"}>
          {empty ? "想让 Bot 做个什么应用？" : "让 Bot 做个应用"}
        </h2>
        <DropdownMenu>
          <DropdownMenuTrigger asChild>
            <Button
              variant="ghost"
              className="min-w-0 max-w-full max-md:h-10"
              disabled={pending}
              aria-label={"选择 Bot，当前是 " + bot.name}
            >
              <BotAvatar id={bot.id} size={20} mood={problem ? "offline" : "idle"} />
              <span className="max-w-40 truncate">{bot.name}</span>
              <Icon name="chevron-down" />
            </Button>
          </DropdownMenuTrigger>
          <DropdownMenuContent align="end" aria-label="选择 Bot">
            {bots.map((item) => (
              <DropdownMenuItem key={item.id} onSelect={() => choose(item.id)}>
                <BotAvatar
                  id={item.id}
                  size={20}
                  mood={workspaceStatus(item) === "ready" ? "idle" : "offline"}
                />
                <span className="max-w-44 truncate">{item.name}</span>
                {workspaceStatus(item) !== "ready" && (
                  <span className="text-muted-foreground">
                    {WORKSPACE_LABELS[workspaceStatus(item)]}
                  </span>
                )}
                {item.id === bot.id && <Icon name="check" />}
              </DropdownMenuItem>
            ))}
            <DropdownMenuItem onSelect={onNewBot}>
              <Icon name="plus" />
              新建 Bot
            </DropdownMenuItem>
          </DropdownMenuContent>
        </DropdownMenu>
      </div>
      <Composer
        botId={bot.id}
        placeholder="描述要解决的问题，也可以附一张参考图"
        draft={draft}
        upload={upload}
        onSend={async (text, attachments, _reply, clientMessageId) => {
          if (problem) throw new Error(problem);
          const body = {
            text,
            appTarget: "new" as const,
            ...(attachments.length && { attachments }),
            clientMessageId,
          };
          const issue = schemaProblem(sendMessageBodySchema, body);
          if (issue) throw new Error(issue);
          await onAsk(bot, body);
        }}
      />
      {problem && (
        <p className="text-body-sm text-attention">
          {problem}{" "}
          <Link className="underline" to={paths.botDetails(bot.id)}>
            查看工作环境
          </Link>
        </p>
      )}
      <div className="flex flex-wrap items-center gap-2">
        {examples.map(([title, text]) => (
          <Button
            key={title}
            variant="outline"
            size="sm"
            className="max-md:h-10"
            disabled={pending}
            onClick={() => {
              if (value) draft.prepare(title, text);
              else {
                draft.change(text);
                draft.requestFocus();
              }
            }}
          >
            {title}
          </Button>
        ))}
      </div>
    </section>
  );
}
