/** 置顶入口和按钮共用外框提供的当前成员列表。列表不可用时不从旧应用资料推测置顶状态。 */
import type { AppPin } from "@minibot/protocol/api";
import { createContext, useContext } from "react";
import { Link } from "react-router";
import { Button } from "#components/ui/button.tsx";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "#components/ui/dropdown-menu.tsx";
import { usePaths } from "#lib/paths.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";

type Pins = {
  items: readonly AppPin[] | undefined;
  error?: string | undefined;
  retry: () => void;
  change: (id: string, pinned: boolean) => Promise<void>;
};
const PinsContext = createContext<Pins | null>(null);

/** 登录后的外框和设计稿分别提供真实数据和本地数据。 */
export const AppPinsProvider = PinsContext.Provider;

/** 侧栏展示的顺序由服务端返回，出错时不沿用旧名单。 */
export function useAppPins() {
  return useContext(PinsContext);
}

/** 只放在可用的正式应用旁边。请求失败后保留原状态，成员可以重试。 */
export function PinApp({ app }: { app: AppPin }) {
  const pins = useAppPins();
  const pinned = pins?.items?.some((item) => item.id === app.id) ?? false;
  const action = useAction(() => pins?.change(app.id, !pinned));
  if (!pins) return null;
  if (pins.error)
    return (
      <Button size="sm" variant="ghost" onClick={pins.retry}>
        重试置顶列表
      </Button>
    );
  const label = pinned ? "取消置顶" : "置顶";
  return (
    <div className="flex flex-wrap items-center gap-1">
      <Button
        size="sm"
        variant="ghost"
        className="max-md:h-10"
        disabled={!pins.items || action.pending}
        aria-label={label + " " + app.name}
        aria-pressed={pinned}
        title={pinned ? "从我的侧栏移除" : "置顶到我的侧栏"}
        onClick={() => void action.run()}
      >
        {action.pending ? "保存中" : label}
      </Button>
      {action.error && (
        <span role="alert" className="text-label-sm text-destructive">
          {action.error}
        </span>
      )}
    </div>
  );
}

/** 置顶行的菜单不触发导航，也不改变其他成员的排列。 */
export function PinnedAppMenu({ app }: { app: AppPin }) {
  const pins = useAppPins();
  const paths = usePaths();
  const remove = useAction(() => pins?.change(app.id, false));
  return (
    <>
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="absolute top-1.5 right-1 max-md:top-0 max-md:h-10 max-md:w-9"
            aria-label={zh`${app.name}的应用操作`}
            disabled={remove.pending}
            data-on-hover
          >
            …
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end">
          <DropdownMenuItem asChild>
            <Link to={paths.app(app.id)}>应用详情</Link>
          </DropdownMenuItem>
          <DropdownMenuItem onSelect={() => void remove.run()}>取消置顶</DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
      {remove.error && (
        <p className="px-2 text-label-sm text-destructive" role="alert">
          {remove.error}
        </p>
      )}
    </>
  );
}
