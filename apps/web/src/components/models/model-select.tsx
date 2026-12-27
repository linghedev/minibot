/**
 * 选模型的选择框，按 provider 分组。只列出 server 上已经接入的 provider 的模型（PRD M-3）。
 * 模型有一百多个，所以和时区选择框一样：上面是筛选框，下面是列表，键盘可以上下移动、回车选中。
 * 当前的值不在其中时（它的 provider 退出了，PRD M-5 规定 Bot 的模型不跟着改），照样显示它，标明现在用不了。
 */
import { Fragment, type KeyboardEvent, useId, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Input } from "#components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import {
  DEFAULT_VALUE,
  defaultModelLabel,
  modelMenu,
  modelName,
} from "#lib/settings/model-select.ts";
import { cn } from "#lib/utils.ts";
import type { Provider } from "@minibot/protocol/api";

/**
 * @param props.value 选中的模型；`undefined` 表示用团队的默认模型
 * @param props.withDefault 在最前面加一项「默认（xxx）」，选它时 `onChange` 收到 `undefined`。给 Bot 选模型时用
 * @param props.defaultModel 团队的默认模型，写在「默认」那一项的括号里；还没选时是 `undefined`
 * @param props.modelNameOnly 收起时只显示模型名，展开后仍按提供方分组
 */
export function ModelSelect({
  id,
  providers,
  value,
  withDefault = false,
  defaultModel,
  modelNameOnly = false,
  disabled,
  onChange,
}: {
  id?: string;
  providers: readonly Provider[];
  value: string | undefined;
  withDefault?: boolean;
  defaultModel?: string | undefined;
  modelNameOnly?: boolean;
  disabled?: boolean;
  onChange: (model: string | undefined) => void;
}) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const menu = modelMenu(providers, { value, withDefault, defaultModel, query });
  const values = [...menu.extras.map((e) => e.value), ...menu.groups.flatMap((g) => g.models)];
  const selected = value ?? (withDefault ? DEFAULT_VALUE : "");
  const ref = value ?? (withDefault ? defaultModel : undefined);
  const provider = providers.find((p) => ref?.startsWith(`${p.id}/`));
  const display = value ?? (withDefault ? defaultModelLabel(defaultModel) : "");
  const optionId = (index: number) => `${listId}-${index}`;
  const indices = new Map(values.map((v, i) => [v, i]));

  const close = () => {
    setOpen(false);
    setQuery("");
    setActive(0);
  };
  const choose = (next: string) => {
    close();
    const picked = next === DEFAULT_VALUE ? undefined : next;
    if (picked !== value) onChange(picked);
  };
  const openAtCurrent = () => {
    setActive(indices.get(selected) ?? 0);
    setOpen(true);
  };
  const move = (index: number) => {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.nativeEvent.isComposing) return;
    if (e.key === "ArrowDown" && values.length > 0) {
      e.preventDefault();
      move(Math.min(active + 1, values.length - 1));
    } else if (e.key === "ArrowUp" && values.length > 0) {
      e.preventDefault();
      move(Math.max(active - 1, 0));
    } else if (e.key === "Enter" && values[active]) {
      e.preventDefault();
      choose(values[active]);
    }
  };
  const option = (v: string, label?: string) => {
    const index = indices.get(v)!;
    return (
      <li
        key={v}
        id={optionId(index)}
        role="option"
        aria-selected={selected === v}
        aria-label={label ?? v}
        title={label ?? v}
        data-active={index === active}
        onMouseMove={() => setActive(index)}
        onClick={() => choose(v)}
        className="relative flex min-h-10 shrink-0 scroll-mt-9 cursor-pointer items-center rounded-sm py-2 pr-8 pl-2.5 text-body-sm select-none data-[active=true]:bg-accent aria-selected:text-brand"
      >
        <span className={cn("wrap-anywhere", v !== DEFAULT_VALUE && "font-mono text-mono-md")}>
          {label ?? modelName(v)}
        </span>
        {selected === v && <Icon name="check" className="absolute right-2.5" />}
      </li>
    );
  };

  return (
    <Popover open={open} onOpenChange={(next) => (next ? openAtCurrent() : close())}>
      <PopoverTrigger asChild>
        <button
          id={id}
          type="button"
          disabled={disabled}
          title={display}
          aria-haspopup="listbox"
          aria-expanded={open}
          className="@container flex min-h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-card px-3 text-left text-body-sm whitespace-nowrap focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:text-faint-foreground"
        >
          {ref && (modelNameOnly || provider) ? (
            <span className="flex min-w-0 flex-1 flex-col gap-0.5 py-1.5 @xs:flex-row @xs:items-center @xs:gap-2">
              {!modelNameOnly && provider && (
                <span className="truncate text-label-md text-muted-foreground @xs:max-w-1/2 @xs:shrink-0 @xs:border-r @xs:pr-2">
                  {value === undefined ? "默认 · " : ""}
                  {provider.name}
                </span>
              )}
              <span className="truncate font-mono text-mono-md">{modelName(ref)}</span>
            </span>
          ) : (
            <span
              className={cn(
                "truncate",
                value !== undefined && "font-mono",
                !display && "text-faint-foreground",
              )}
            >
              {display || "选一个模型"}
            </span>
          )}
          <Icon name="chevron-down" className="shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        collisionPadding={12}
        className="flex max-h-(--radix-popover-content-available-height) flex-col gap-1 p-2"
        onOpenAutoFocus={() => {
          // 目录可能有上百项，打开时让当前选项出现在滚动区域里。
          requestAnimationFrame(() =>
            document.getElementById(optionId(active))?.scrollIntoView({ block: "nearest" }),
          );
        }}
      >
        <Input
          role="combobox"
          aria-label="按名称找模型"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={values[active] ? optionId(active) : undefined}
          placeholder="搜索模型或提供方"
          className="shrink-0"
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        {values.length > 0 ? (
          <ul
            key={query}
            id={listId}
            role="listbox"
            className="flex max-h-80 flex-col overflow-y-auto overscroll-contain"
          >
            {menu.extras.map((e) => option(e.value, e.label))}
            {menu.extras.length > 0 && menu.groups.length > 0 && (
              <li role="presentation" className="my-1 border-t" />
            )}
            {menu.groups.map((g) => (
              <Fragment key={g.providerId}>
                <li
                  role="presentation"
                  className="sticky top-0 z-10 flex min-h-9 items-center justify-between gap-2 bg-popover px-2.5 text-label-md font-medium text-muted-foreground"
                >
                  <span className="truncate">{g.providerName}</span>
                  <span className="text-label-sm">{g.models.length}</span>
                </li>
                {g.models.map((m) => option(m))}
              </Fragment>
            ))}
          </ul>
        ) : (
          <p className="px-2.5 py-2 text-body-sm text-muted-foreground">
            {query.trim() ? `没有名称里带「${query.trim()}」的模型。` : "还没有可选模型。"}
          </p>
        )}
      </PopoverContent>
    </Popover>
  );
}
