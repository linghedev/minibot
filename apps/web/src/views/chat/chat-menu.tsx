/**
 * 群聊顶栏的菜单负责管理、退出与删除。删除确认弹窗写明会删掉多少条消息、哪些例行任务，
 * 这些数字打开弹窗时才向外层要（`onOpen`），外层取到后经 `impact` 传回来。只接收数据和回调，正式页面和设计稿共用。
 */
import { useState } from "react";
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
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { WorkingDots } from "#components/status.tsx";
import { chatDeletionText } from "./chat-menu.logic.ts";
import { useAction } from "#lib/use-action.ts";
import type { Loaded } from "#views/settings/settings.tsx";
import type { ChatImpact } from "@minibot/protocol/api";

/**
 * 群聊菜单要的数据和回调。
 * - `impact`：删除会一起删掉什么；弹窗打开之前可以是还没取（没有 `data` 也没有 `error`）。
 * - `botName`：按 Bot id 找名称，写例行任务属于谁。
 * - `onOpen`：确认弹窗打开了，外层这时去取（或重新取）`impact`。
 * - `onDelete`：删除；成功后由外层跳走，弹窗不用自己关。
 */
export type ChatMenu = {
  impact: Loaded<ChatImpact>;
  botName: (botId: string) => string | undefined;
  onOpen: () => void;
  onDelete: () => Promise<unknown> | void;
};

/**
 * 群聊名加一个向下的箭头，点了展开菜单。没有 `menu` 时只显示群聊名。
 * @param props.name 群聊名
 */
export function ChatTitleMenu({
  name,
  menu,
  onManage,
  onLeave,
}: {
  name: string;
  menu?: ChatMenu | undefined;
  onManage: () => void;
  onLeave?: (() => void) | undefined;
}) {
  const [confirming, setConfirming] = useState(false);
  const remove = useAction(menu?.onDelete ?? (() => {}));
  if (!menu) return <h1 className="min-w-0 flex-1 truncate text-title">{name}</h1>;
  const { impact } = menu;
  return (
    <div className="flex min-w-0 flex-1">
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="sm"
            className="-ml-2 min-w-0 max-w-full gap-1 px-2 text-foreground"
            aria-label={`群聊「${name}」的菜单`}
          >
            <h1 className="truncate text-title">{name}</h1>
            <Icon name="chevron-down" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent>
          <DropdownMenuItem onSelect={onManage}>
            <Icon name="settings" />
            管理群聊
          </DropdownMenuItem>
          {onLeave && <DropdownMenuItem onSelect={onLeave}>退出群聊</DropdownMenuItem>}
          <DropdownMenuItem
            variant="destructive"
            onSelect={() => {
              remove.reset();
              setConfirming(true);
              menu.onOpen();
            }}
          >
            <Icon name="trash" />
            删除这个群聊
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      <AlertDialog open={confirming} onOpenChange={setConfirming}>
        <AlertDialogContent>
          <AlertDialogTitle>删除群聊「{name}」？</AlertDialogTitle>
          {"data" in impact ? (
            <AlertDialogDescription>
              {chatDeletionText(impact.data, menu.botName)}
              正在这里执行的任务会先停止。对所有成员都会删掉，正开着这个群聊的人会回到首页。
            </AlertDialogDescription>
          ) : impact.error ? (
            <div className="flex flex-wrap items-center gap-3">
              <FieldHint error>没取到要删掉的内容：{impact.error}</FieldHint>
              <Button variant="outline" size="sm" onClick={impact.onRetry}>
                重试
              </Button>
            </div>
          ) : (
            <AlertDialogDescription className="flex items-center gap-2">
              <WorkingDots className="text-brand" /> 正在统计会删掉哪些内容
            </AlertDialogDescription>
          )}
          {remove.error && <FieldHint error>没有删除：{remove.error}</FieldHint>}
          <AlertDialogFooter>
            <AlertDialogCancel>取消</AlertDialogCancel>
            <AlertDialogAction
              disabled={remove.pending || !("data" in impact)}
              onClick={(e) => {
                // 等删除有了结果再关：失败时原因要显示在这个弹窗里。成功后外层会跳走。
                e.preventDefault();
                void remove.run();
              }}
            >
              删除这个群聊
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
