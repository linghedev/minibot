/**
 * 团队和 Bot 资料库共用的文件行。当天、当周和更早的分组由资料库统一处理。
 * 团队资料库多一列交付它的 Bot，Bot 资料库多一个删除操作。
 * 点行的其余地方等于点文件卡片：能预览的预览，不能的下载。窄屏下每一项变成两行，操作排在第二行。
 * 只接收数据和回调，不取数据。
 */
import { SaveButton } from "#components/save-button.tsx";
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
import { fileUrl, formatFileSize } from "#lib/files/files.ts";
import { formatTime } from "#lib/text/format.ts";
import type { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

/** 一份成果在哪个对话：显示的文字，和跳到那条消息的地址（原对话或消息已删除时没有）。 */
export type DeliverableWhere = { text: string; to?: string };

/**
 * 一份成果在哪个对话（PRD F-4）：Bot 自己的对话写「在对话里」，群聊写「在「项目周会」」。原对话已删除时写明、不能跳。
 * @param chats 对话列表（取到之后再调用）：不在里面的对话就是已经删了
 * @param paths `usePaths()` 的结果
 */
export function deliverableWhere(
  item: Deliverable,
  chats: readonly Chat[],
  paths: Pick<ReturnType<typeof usePaths>, "botMessage" | "chatMessage">,
): DeliverableWhere {
  const gone = { text: "原对话已删除" };
  if (!item.chatId) return gone;
  const chat = chats.find((c) => c.id === item.chatId);
  if (!chat) return gone;
  const messageId = item.messageId;
  if (chat.kind === "bot")
    return { text: "在对话里", ...(messageId && { to: paths.botMessage(chat.botId, messageId) }) };
  return {
    text: `在「${chat.name}」`,
    ...(messageId && { to: paths.chatMessage(item.chatId, messageId) }),
  };
}

/** 文件行的预览与下载只跟文件类型有关。传入删除回调时加上确认弹窗。 */
export function DeliverableRow({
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
      <div className="flex min-w-0 items-center gap-3 text-label-sm text-muted-foreground @max-2xl:w-full @md:@max-2xl:pl-11 @max-md:gap-2 @max-xs:gap-1">
        {bot === "unknown" && (
          <span className="flex min-w-16 flex-col @2xl:w-28">
            <span className="truncate text-foreground" title={item.botName}>
              {item.botName}
            </span>
            <span className="whitespace-nowrap">Bot 已删除</span>
          </span>
        )}
        {bot && bot !== "unknown" && (
          <span className="flex min-w-0 shrink items-center gap-1.5 text-foreground @2xl:w-28">
            <BotAvatar id={bot.id} size={20} />
            <span className="truncate">{bot.name}</span>
          </span>
        )}
        <span className="min-w-0 truncate @2xl:w-32">{where.text}</span>
        <span className="whitespace-nowrap tabular-nums @2xl:w-24">
          {formatTime(item.createdAt, now)}
        </span>
        <span className="ml-auto flex items-center">
          <SaveButton target={{ kind: "file", id: file.id }} />
          <DownloadButton file={file} />
          {where.to ? (
            <Button variant="ghost" size="icon-sm" asChild>
              <Link to={where.to} aria-label="跳到消息">
                <Icon name="chevron-right" />
              </Link>
            </Button>
          ) : (
            // 占住按钮的位置，各行的列对齐。
            <span className="size-7 @max-sm:hidden" />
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
