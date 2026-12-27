/** 侧栏对话行的搜索入口和导航链接分开，选择搜索时保留正在阅读的对话。 */
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import type { SidebarItem } from "#lib/chats/sidebar.ts";
import { zh } from "#lib/text/spacing.ts";

/** 挂在导航链接旁边，打开菜单时不会跟着切换对话。 */
export function SidebarMenu({ item, onSearch }: { item: SidebarItem; onSearch: () => void }) {
  const { name } = item;
  return (
    <DropdownMenu>
      <DropdownMenuTrigger asChild>
        <Button
          variant="ghost"
          size="icon-sm"
          className="absolute top-1/2 right-1 -translate-y-1/2"
          aria-label={zh`${name}的对话操作`}
          data-on-hover
        >
          …
        </Button>
      </DropdownMenuTrigger>
      <DropdownMenuContent align="end">
        <DropdownMenuItem onSelect={onSearch}>搜索此对话</DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
