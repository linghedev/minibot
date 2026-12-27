/**
 * 窄屏抽屉，拷自 shadcn/ui（new-york-v4）的 sheet，基于 Radix Dialog。左边放侧栏，右边放 Bot 详情。
 */
import { Dialog as SheetPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "#lib/utils.ts";

/** 抽屉的根，`open` 和 `onOpenChange` 控制开关。 */
function Sheet(props: React.ComponentProps<typeof SheetPrimitive.Root>) {
  return <SheetPrimitive.Root data-slot="sheet" {...props} />;
}

/** 抽屉本体。`title` 只给读屏软件用，不显示。 */
function SheetContent({
  className,
  children,
  title,
  side = "left",
  ...props
}: React.ComponentProps<typeof SheetPrimitive.Content> & {
  title: string;
  side?: "left" | "right";
}) {
  return (
    <SheetPrimitive.Portal>
      <SheetPrimitive.Overlay
        data-slot="sheet-overlay"
        className="fixed inset-0 z-50 bg-black/40"
      />
      <SheetPrimitive.Content
        data-slot="sheet-content"
        data-side={side}
        aria-describedby={undefined}
        className={cn(
          "fixed inset-y-0 z-50 flex flex-col shadow-popover",
          side === "left"
            ? "left-0 w-sidebar max-w-[85vw]"
            : "right-0 w-100 max-w-full bg-background",
          className,
        )}
        {...props}
      >
        <SheetPrimitive.Title className="sr-only">{title}</SheetPrimitive.Title>
        {children}
      </SheetPrimitive.Content>
    </SheetPrimitive.Portal>
  );
}

export { Sheet, SheetContent };
