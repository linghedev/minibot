/**
 * 弹窗，拷自 shadcn/ui（new-york-v4），基于 Radix Dialog：焦点锁在弹窗里、Esc 和点遮罩关闭、关闭后焦点回到打开它的按钮。
 * 按 DESIGN.md「弹窗」一条改过：宽 440px 左右、24px 圆角、唯一带阴影的东西；关闭按钮用自己的图标。
 */
import { Dialog as DialogPrimitive } from "radix-ui";
import type * as React from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { cn } from "#lib/utils.ts";

/** 弹窗的根，`open` 和 `onOpenChange` 控制开关。 */
function Dialog(props: React.ComponentProps<typeof DialogPrimitive.Root>) {
  return <DialogPrimitive.Root data-slot="dialog" {...props} />;
}

/** 打开弹窗的控件，弹窗关闭时焦点回到这里。 */
const DialogTrigger = DialogPrimitive.Trigger;

/** 弹窗本体，连同背后的遮罩一起渲染到 body 下。 */
function DialogContent({
  className,
  children,
  showCloseButton = true,
  fullScreen = false,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Content> & {
  showCloseButton?: boolean;
  fullScreen?: boolean;
}) {
  return (
    <DialogPrimitive.Portal>
      <DialogPrimitive.Overlay
        data-slot="dialog-overlay"
        className="fixed inset-0 z-50 bg-black/40"
      />
      <DialogPrimitive.Content
        data-slot="dialog-content"
        className={cn(
          fullScreen
            ? "fixed inset-0 z-50 flex min-w-0 flex-col bg-background text-foreground"
            : "fixed top-1/2 left-1/2 z-50 grid grid-cols-1 w-[calc(100%-2rem)] max-w-md -translate-1/2 gap-4 rounded-3xl border bg-popover p-6 text-popover-foreground shadow-popover",
          className,
        )}
        {...props}
      >
        {children}
        {showCloseButton && (
          <DialogPrimitive.Close
            aria-label="关闭"
            className="absolute top-4 right-4 inline-flex size-8 cursor-pointer items-center justify-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <Icon name="close" />
          </DialogPrimitive.Close>
        )}
      </DialogPrimitive.Content>
    </DialogPrimitive.Portal>
  );
}

/** 标题和说明的容器。 */
function DialogHeader({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-header"
      className={cn("flex flex-col gap-1.5 pr-8", className)}
      {...props}
    />
  );
}

/** 操作按钮的容器：靠右，主操作放最后。 */
function DialogFooter({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="dialog-footer"
      className={cn("flex flex-wrap justify-end gap-2", className)}
      {...props}
    />
  );
}

/** 弹窗标题，读屏软件用它作弹窗的名字。 */
function DialogTitle({ className, ...props }: React.ComponentProps<typeof DialogPrimitive.Title>) {
  return (
    <DialogPrimitive.Title
      data-slot="dialog-title"
      className={cn("text-headline-md", className)}
      {...props}
    />
  );
}

/** 标题下的说明。 */
function DialogDescription({
  className,
  ...props
}: React.ComponentProps<typeof DialogPrimitive.Description>) {
  return (
    <DialogPrimitive.Description
      data-slot="dialog-description"
      className={cn("text-body-sm text-muted-foreground", className)}
      {...props}
    />
  );
}

export {
  Dialog,
  DialogTrigger,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
};
