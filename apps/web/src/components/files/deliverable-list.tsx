/**
 * 成果列表（DESIGN.md「成果列表」）：Bot 页「成果」和看板「成果」共用。按「今天 / 本周 / 更早」分组，每组一张卡片，一行一个文件：
 * 方块、文件名、「大小 · 说明」，看板上多一列交付它的 Bot，然后是在哪个对话、时间和操作（下载、跳到消息、Bot 页上多一个删除）。
 * 点行的其余地方等于点文件卡片：能预览的预览，不能的下载。窄屏下每一项变成两行，操作排在第二行。
 * 只接收数据和回调，不取数据。
 */
import type { Bot, Chat, Deliverable } from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { DownloadButton, FileName, FileThumb, useFileOpener } from "./file-card.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogTitle,
} from "#components/ui/alert-dialog.tsx";
import { Button } from "#components/ui/button.tsx";
import { Card } from "#components/ui/card.tsx";
import { DAY_GROUP_TITLES, fileUrl, formatFileSize, groupByDay } from "#lib/files/files.ts";
import { formatTime } from "#lib/text/format.ts";
import type { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

/** 一份成果在哪个对话：显示的文字，和跳到那条消息的地址（所在的群聊已删除时没有）。 */
export type DeliverableWhere = { text: string; to?: string };

/**
 * 一份成果在哪个对话（PRD F-4）：Bot 自己的对话写「在对话里」，群聊写「在「项目周会」」，所在的群聊已删除时写明、不能跳。
 * @param chats 对话列表（取到之后再调用）：不在里面的对话就是已经删了
 * @param paths `usePaths()` 的结果
 */
export function deliverableWhere(
  item: Deliverable,
  chats: readonly Chat[],
  paths: Pick<ReturnType<typeof usePaths>, "botMessage" | "chatMessage">,
): DeliverableWhere {
  const gone = { text: "所在的群聊已删除" };
  if (!item.chatId) return gone;
  const chat = chats.find((c) => c.id === item.chatId);
  if (!chat) return gone;
  const messageId = item.messageId;
  if (chat?.kind === "bot")
    return { text: "在对话里", ...(messageId && { to: paths.botMessage(chat.botId, messageId) }) };
  return {
    text: `在「${chat.name}」`,
    ...(messageId && { to: paths.chatMessage(item.chatId, messageId) }),
  };
}

function Row({
  item,
  bot,
  where,
  now,
  onDelete,
}: {
  item: Deliverable;
  bot?: Bot | "unknown" | undefined;
  where: DeliverableWhere;
  now: number;
  onDelete?: (() => Promise<unknown> | void) | undefined;
}) {
  const { file } = item;
  const opener = useFileOpener(file);
  const [confirming, setConfirming] = useState(false);
  const remove = useAction(async () => {
    await onDelete?.();
    setConfirming(false);
  });
  const body = (
    <>
      <FileThumb file={file} />
      <span className="flex min-w-0 flex-1 flex-col">
        <FileName name={file.name} />
        <span className="truncate text-label-sm text-muted-foreground">
          {[formatFileSize(file.size), item.note].filter(Boolean).join(" · ")}
        </span>
      </span>
    </>
  );
  const main =
    "flex min-w-0 flex-1 basis-0 items-center gap-3 self-stretch py-2 text-left @max-2xl:basis-full";
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 border-b px-4 last:border-b-0 hover:bg-accent @max-2xl:pb-2">
      {opener.action === "preview" ? (
        <button type="button" onClick={opener.show} className={`${main} cursor-pointer`}>
          {body}
        </button>
      ) : opener.action === "pdf" ? (
        <a href={fileUrl(file.id, true)} target="_blank" rel="noopener noreferrer" className={main}>
          {body}
        </a>
      ) : (
        <a href={fileUrl(file.id)} download={file.name} className={main}>
          {body}
        </a>
      )}
      <div className="flex min-w-0 items-center gap-3 text-label-sm text-muted-foreground @max-2xl:w-full @max-2xl:pl-11">
        {bot !== undefined && (
          <span className="flex min-w-0 shrink items-center gap-1.5 text-foreground @2xl:w-28">
            {bot !== "unknown" && <BotAvatar id={bot.id} size={20} />}
            <span className="truncate">{bot === "unknown" ? "已删除的 Bot" : bot.name}</span>
          </span>
        )}
        <span className="min-w-0 truncate @2xl:w-32">{where.text}</span>
        <span className="whitespace-nowrap tabular-nums @2xl:w-24">
          {formatTime(item.createdAt, now)}
        </span>
        <span className="ml-auto flex items-center">
          <DownloadButton file={file} />
          {where.to ? (
            <Button variant="ghost" size="icon-sm" asChild>
              <Link to={where.to} aria-label="跳到消息">
                <Icon name="chevron-right" />
              </Link>
            </Button>
          ) : (
            // 占住按钮的位置，各行的列对齐。
            <span className="size-7" />
          )}
          {onDelete && (
            <Button
              variant="destructive"
              size="icon-sm"
              aria-label={`删除 ${file.name}`}
              onClick={() => setConfirming(true)}
            >
              <Icon name="trash" />
            </Button>
          )}
        </span>
      </div>
      {opener.action === "preview" && opener.dialog}
      {onDelete && (
        <AlertDialog
          open={confirming}
          onOpenChange={(open) => {
            setConfirming(open);
            remove.reset();
          }}
        >
          <AlertDialogContent>
            <AlertDialogTitle>删除「{file.name}」？</AlertDialogTitle>
            <AlertDialogDescription>
              删除后对话里的卡片只留下文件名，不能再下载。不能恢复。
            </AlertDialogDescription>
            {remove.error && (
              <p role="alert" className="text-label-sm text-destructive">
                没有删除：{remove.error}
              </p>
            )}
            <AlertDialogFooter>
              <AlertDialogCancel>取消</AlertDialogCancel>
              <AlertDialogAction
                disabled={remove.pending}
                onClick={(e) => {
                  // 等删除有了结果再关：失败时原因要显示在这个弹窗里。
                  e.preventDefault();
                  void remove.run();
                }}
              >
                删除
              </AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      )}
    </li>
  );
}

/**
 * 成果列表。
 * @param props.items 成果，最新的在前
 * @param props.timezone 团队默认时区，分组按它算
 * @param props.bots 给了就多一列交付它的 Bot（看板）；查不到的写「已删除的 Bot」
 * @param props.where 每一份在哪个对话、跳到哪里
 * @param props.onDelete 给了就能删除（Bot 页）。返回 Promise 时等它结束再关确认弹窗，失败的原因写在弹窗里
 */
export function DeliverableList({
  items,
  now,
  timezone,
  bots,
  where,
  onDelete,
}: {
  items: readonly Deliverable[];
  now: number;
  timezone: string;
  bots?: ReadonlyMap<string, Bot>;
  where: (item: Deliverable) => DeliverableWhere;
  onDelete?: (item: Deliverable) => Promise<unknown> | void;
}) {
  return (
    <div className="flex min-w-0 flex-col gap-6">
      {groupByDay(items, (d) => d.createdAt, now, timezone).map(({ group, items: list }) => (
        <section key={group} className="flex flex-col gap-2">
          <h2 className="text-label-md text-muted-foreground">{DAY_GROUP_TITLES[group]}</h2>
          <Card className="gap-0 overflow-hidden p-0">
            <ul className="@container">
              {list.map((item) => (
                <Row
                  key={item.id}
                  item={item}
                  bot={bots && (bots.get(item.botId) ?? "unknown")}
                  where={where(item)}
                  now={now}
                  onDelete={onDelete && (() => onDelete(item))}
                />
              ))}
            </ul>
          </Card>
        </section>
      ))}
    </div>
  );
}
