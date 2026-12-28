/**
 * 侧栏每条对话的菜单和分组选择。分组按名称归并，最后一条移走后组名自动消失。Bot 改名沿用设置里的校验和保存操作。
 */
import { useState } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "#components/ui/dialog.tsx";
import { Input, Label } from "#components/ui/input.tsx";
import type { SidebarItem, useSidebar } from "#lib/chats/sidebar.ts";
import { usePaths } from "#lib/paths.ts";
import { zh } from "#lib/text/spacing.ts";

/** 挂在导航链接旁边，打开菜单时不会跟着切换对话。 */
export function SidebarMenu({
  item,
  side,
  groups,
  onSearch,
}: {
  item: SidebarItem;
  side: ReturnType<typeof useSidebar>;
  groups: readonly string[];
  onSearch: () => void;
}) {
  const paths = usePaths();
  const { id, name, pref, bot } = item;
  const [choosing, setChoosing] = useState(false);
  const [value, setValue] = useState("");
  const move = (group?: string) => {
    setChoosing(false);
    side.change(id, { group, pinned: false, hidden: false });
  };
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute right-1 bottom-1 max-md:h-10 max-md:w-9"
            aria-label={zh`${name}的对话操作`}
            data-on-hover
          >
            …
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          {pref.archived ? (
            <DropdownMenuItem onSelect={() => side.change(id, { archived: false, hidden: false })}>
              恢复到主列表
            </DropdownMenuItem>
          ) : (
            <>
              <DropdownMenuItem
                onSelect={() => side.change(id, { pinned: !pref.pinned, hidden: false })}
              >
                {pref.pinned ? "取消置顶" : "置顶"}
              </DropdownMenuItem>
              <DropdownMenuItem
                onSelect={() => {
                  setValue("");
                  setChoosing(true);
                }}
              >
                移动到分组
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => side.change(id, { archived: true, hidden: false })}>
                归档对话
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={() => side.change(id, { hidden: !pref.hidden })}>
                {pref.hidden ? "取消隐藏" : "隐藏对话"}
              </DropdownMenuItem>
            </>
          )}
          <DropdownMenuItem onSelect={() => side.change(id, { muted: !pref.muted })}>
            {pref.muted ? "取消免打扰" : "设为免打扰"}
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={onSearch}>搜索此对话</DropdownMenuItem>
          {bot && (
            <DropdownMenuItem asChild>
              <Link to={paths.botSettings(bot.id, "name")}>重命名 Bot</Link>
            </DropdownMenuItem>
          )}
          {(!item.unread || pref.unread) && (
            <DropdownMenuItem onSelect={() => side.change(id, { unread: !pref.unread })}>
              {pref.unread ? "取消手动未读" : "标为未读"}
            </DropdownMenuItem>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={choosing} onOpenChange={setChoosing}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>移动到分组</DialogTitle>
            <DialogDescription className="wrap-anywhere">
              整理「{name}」，只影响你在这个浏览器里的侧栏。移动后取消置顶和隐藏。
            </DialogDescription>
          </DialogHeader>
          {(groups.length > 0 || pref.group) && (
            <div className="flex max-h-40 flex-col gap-1 overflow-y-auto">
              {groups.map((group) => (
                <Button
                  key={group}
                  variant="ghost"
                  className="justify-start"
                  onClick={() => move(group)}
                >
                  <span className="truncate">{group}</span>
                  {group === pref.group && " · 当前"}
                </Button>
              ))}
              {pref.group && (
                <Button variant="ghost" className="justify-start" onClick={() => move()}>
                  移出分组
                </Button>
              )}
            </div>
          )}
          <form
            className="flex min-w-0 flex-col gap-3"
            onSubmit={(event) => {
              event.preventDefault();
              if (value.trim()) move(value.trim());
            }}
          >
            <Label htmlFor="sidebar-group">新建分组</Label>
            <Input
              id="sidebar-group"
              value={value}
              maxLength={32}
              placeholder="分组名称"
              onChange={(event) => setValue(event.target.value)}
            />
            <DialogFooter>
              <Button variant="ghost" onClick={() => setChoosing(false)}>
                取消
              </Button>
              <Button type="submit" disabled={!value.trim()}>
                {groups.includes(value.trim()) ? "移入分组" : "新建并移入"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>
    </>
  );
}
