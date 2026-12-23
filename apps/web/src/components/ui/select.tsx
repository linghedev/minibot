/**
 * 下拉选择，拷自 shadcn/ui（new-york-v4），基于 Radix Select：键盘上下选择、输入字母跳转、读屏软件可用。
 * 按 DESIGN.md 改过：触发器和输入框一样高 40px，列表是带阴影的浮层；去掉了滚动按钮（列表本身可以滚动），图标换成自己的。
 */
import { Select as SelectPrimitive } from "radix-ui";
import type * as React from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { cn } from "#lib/utils.ts";

/** 下拉选择的根，`value` 和 `onValueChange` 控制选中项。 */
function Select(props: React.ComponentProps<typeof SelectPrimitive.Root>) {
  return <SelectPrimitive.Root data-slot="select" {...props} />;
}

/** 显示当前选中项；没有选中时显示 `placeholder`。 */
function SelectValue(props: React.ComponentProps<typeof SelectPrimitive.Value>) {
  return <SelectPrimitive.Value data-slot="select-value" {...props} />;
}

/** 看起来像输入框的触发按钮。要配一个 `Label`，或者写 `aria-label`。 */
function SelectTrigger({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Trigger>) {
  return (
    <SelectPrimitive.Trigger
      data-slot="select-trigger"
      className={cn(
        "flex h-10 w-full cursor-pointer items-center justify-between gap-2 rounded-md border bg-card px-3 text-body-sm whitespace-nowrap focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:text-faint-foreground data-placeholder:text-faint-foreground *:data-[slot=select-value]:truncate",
        className,
      )}
      {...props}
    >
      {children}
      <SelectPrimitive.Icon asChild>
        <Icon name="chevron-down" className="text-muted-foreground" />
      </SelectPrimitive.Icon>
    </SelectPrimitive.Trigger>
  );
}

/** 弹出的列表，紧贴在触发器下方，和触发器一样宽。 */
function SelectContent({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Content>) {
  return (
    <SelectPrimitive.Portal>
      <SelectPrimitive.Content
        data-slot="select-content"
        position="popper"
        sideOffset={4}
        className={cn(
          "relative z-50 max-h-(--radix-select-content-available-height) min-w-(--radix-select-trigger-width) overflow-y-auto rounded-lg border bg-popover p-1 text-popover-foreground shadow-popover",
          className,
        )}
        {...props}
      >
        <SelectPrimitive.Viewport>{children}</SelectPrimitive.Viewport>
      </SelectPrimitive.Content>
    </SelectPrimitive.Portal>
  );
}

/** 一个选项，选中的那个右边有对勾。 */
function SelectItem({
  className,
  children,
  ...props
}: React.ComponentProps<typeof SelectPrimitive.Item>) {
  return (
    <SelectPrimitive.Item
      data-slot="select-item"
      className={cn(
        "relative flex h-9 cursor-pointer items-center rounded-sm pr-8 pl-2.5 text-body-sm outline-none select-none focus:bg-accent data-disabled:pointer-events-none data-disabled:text-faint-foreground",
        className,
      )}
      {...props}
    >
      <SelectPrimitive.ItemText>{children}</SelectPrimitive.ItemText>
      <SelectPrimitive.ItemIndicator className="absolute right-2.5 flex">
        <Icon name="check" />
      </SelectPrimitive.ItemIndicator>
    </SelectPrimitive.Item>
  );
}

export { Select, SelectContent, SelectItem, SelectTrigger, SelectValue };
