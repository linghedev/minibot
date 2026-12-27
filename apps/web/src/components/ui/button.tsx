/**
 * 按钮，拷自 shadcn/ui（new-york-v4），按 DESIGN.md「按钮」一条改过：全部是胶囊形，
 * 键盘焦点用全站统一的 outline（index.css），禁用态一律是 faint 色的字。
 */
import { cva, type VariantProps } from "class-variance-authority";
import { Slot } from "radix-ui";
import type * as React from "react";
import { cn } from "#lib/utils.ts";

const buttonVariants = cva(
  "inline-flex shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-label-lg whitespace-nowrap transition-colors disabled:pointer-events-none disabled:text-faint-foreground [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        // 墨色实底，一个区域只放一个。
        default: "bg-primary text-primary-foreground hover:bg-primary/85 disabled:bg-muted",
        send: "bg-outgoing text-on-outgoing hover:bg-outgoing/90 disabled:bg-selected",
        attach: "bg-accent text-muted-foreground hover:bg-selected hover:text-foreground",
        outline: "border bg-card text-foreground hover:bg-accent",
        "outline-muted": "border bg-muted text-foreground hover:bg-accent",
        ghost: "text-muted-foreground hover:bg-accent hover:text-foreground",
        // 删除、移除；点了之后要弹窗确认。
        destructive: "text-destructive hover:bg-destructive-container",
        // 确认弹窗里真正执行删除的那个按钮。
        "destructive-soft": "bg-destructive-container text-destructive hover:bg-destructive/20",
      },
      size: {
        default: "h-8.5 px-4",
        sm: "h-7 px-3 text-label-md font-medium",
        icon: "size-9",
        "icon-sm": "size-7",
        composer: "size-7 pointer-coarse:size-10",
      },
    },
    defaultVariants: { variant: "default", size: "default" },
  },
);

/** 按钮。只有图标时用 `size="icon"`，并且必须写 `aria-label`。`asChild` 时把样式套到唯一的子元素上（例如链接）。 */
function Button({
  className,
  variant,
  size,
  asChild = false,
  ...props
}: React.ComponentProps<"button"> & VariantProps<typeof buttonVariants> & { asChild?: boolean }) {
  const Comp = asChild ? Slot.Root : "button";
  return (
    <Comp
      data-slot="button"
      className={cn(buttonVariants({ variant, size, className }))}
      // 不写 type 的 <button> 在表单里会变成提交按钮；提交按钮要自己写 type="submit"。
      type={asChild ? undefined : "button"}
      {...props}
    />
  );
}

export { Button, buttonVariants };
