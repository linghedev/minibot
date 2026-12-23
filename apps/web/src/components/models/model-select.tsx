/**
 * 选模型的选择框，按 provider 分组。只列出 server 上已经接入的 provider 的模型（PRD M-3）。
 * 模型有一百多个，所以和时区选择框一样：上面是筛选框，下面是列表，键盘可以上下移动、回车选中。
 * 当前的值不在其中时（它的 provider 退出了，PRD M-5 规定 Bot 的模型不跟着改），照样显示它，标明现在用不了。
 */
import { Fragment, type KeyboardEvent, useId, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Input } from "#components/ui/input.tsx";
import { Popover, PopoverContent, PopoverTrigger } from "#components/ui/popover.tsx";
import { DEFAULT_VALUE, defaultModelLabel, modelMenu } from "#lib/settings/model-select.ts";
import { cn } from "#lib/utils.ts";
import type { Provider } from "@minibot/protocol/api";

/**
 * @param props.value 选中的模型；`undefined` 表示用团队的默认模型
 * @param props.withDefault 在最前面加一项「默认（xxx）」，选它时 `onChange` 收到 `undefined`。给 Bot 选模型时用
 * @param props.defaultModel 团队的默认模型，写在「默认」那一项的括号里；还没选时是 `undefined`
 */
export function ModelSelect({
  id,
  providers,
  value,
  withDefault = false,
  defaultModel,
  disabled,
  onChange,
}: {
  id?: string;
  providers: readonly Provider[];
  value: string | undefined;
  withDefault?: boolean;
  defaultModel?: string | undefined;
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
  const display = value ?? (withDefault ? defaultModelLabel(defaultModel) : "");
  const optionId = (index: number) => `${listId}-${index}`;
  const indexOf = (v: string) => values.indexOf(v);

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
    setQuery("");
    const initial = modelMenu(providers, { value, withDefault, defaultModel, query: "" });
    const initialValues = [
      ...initial.extras.map((e) => e.value),
      ...initial.groups.flatMap((g) => g.models),
    ];
    const index = initialValues.indexOf(selected);
    setActive(index >= 0 ? index : 0);
    setOpen(true);
  };
  const move = (index: number) => {
    setActive(index);
    document.getElementById(optionId(index))?.scrollIntoView({ block: "nearest" });
  };
  const onKeyDown = (e: KeyboardEvent) => {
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
  const option = (v: string, label: string, mono: boolean) => {
    const index = indexOf(v);
    return (
      <li
        key={v}
        id={optionId(index)}
        role="option"
        aria-selected={selected === v}
        data-active={index === active}
        onMouseMove={() => setActive(index)}
        onClick={() => choose(v)}
        className="relative flex h-9 shrink-0 cursor-pointer items-center rounded-sm pr-8 pl-2.5 text-body-sm select-none data-[active=true]:bg-accent"
      >
        <span className={cn("truncate", mono && "font-mono")}>{label}</span>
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
          aria-haspopup="listbox"
          aria-expanded={open}
          className="flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-card px-3 text-body-sm whitespace-nowrap focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:text-faint-foreground"
        >
          <span
            className={cn(
              "truncate",
              value !== undefined && "font-mono",
              !display && "text-faint-foreground",
            )}
          >
            {display || "选一个模型"}
          </span>
          <Icon name="chevron-down" className="text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent className="flex flex-col gap-1">
        <Input
          role="combobox"
          aria-label="按名称找模型"
          aria-expanded
          aria-controls={listId}
          aria-activedescendant={values[active] ? optionId(active) : undefined}
          placeholder="按名称找模型，如 deepseek、claude"
          autoFocus
          value={query}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        {values.length > 0 ? (
          <ul id={listId} role="listbox" className="flex max-h-72 flex-col overflow-y-auto">
            {menu.extras.map((e) => option(e.value, e.label, e.value !== DEFAULT_VALUE))}
            {menu.extras.length > 0 && menu.groups.length > 0 && (
              <li role="presentation" className="my-1 border-t" />
            )}
            {menu.groups.map((g) => (
              <Fragment key={g.providerId}>
                <li
                  role="presentation"
                  className="px-2.5 pt-2 pb-1 text-label-sm text-muted-foreground"
                >
                  {g.providerName}
                </li>
                {g.models.map((m) => option(m, m, true))}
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
