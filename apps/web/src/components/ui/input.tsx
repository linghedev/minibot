/**
 * 单行和多行输入框、表单标签，拷自 shadcn/ui（new-york-v4）的 input、textarea、label，
 * 按 DESIGN.md「表单控件」一条改过：高 40px、10px 圆角，聚焦时描边换成蓝色，`aria-invalid` 时换成红色。
 */
import { Label as LabelPrimitive } from "radix-ui";
import type * as React from "react";
import { cn } from "#lib/utils.ts";

const field =
  "w-full min-w-0 rounded-md border border-input bg-card px-3 text-body-sm text-foreground placeholder:text-faint-foreground focus-visible:border-ring focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none disabled:cursor-not-allowed disabled:text-faint-foreground aria-invalid:border-destructive pointer-coarse:text-body-lg";

/** 单行输入框。出错时设 `aria-invalid`，并在下面用 `FieldHint` 写原因。 */
function Input({ className, type, ...props }: React.ComponentProps<"input">) {
  return (
    <input type={type} data-slot="input" className={cn(field, "h-10", className)} {...props} />
  );
}

/** 多行输入框，高度跟着内容长。 */
function Textarea({ className, ...props }: React.ComponentProps<"textarea">) {
  return (
    <textarea
      data-slot="textarea"
      className={cn(field, "field-sizing-content min-h-24 py-2", className)}
      {...props}
    />
  );
}

/** 输入框上方的标签。用 `htmlFor` 指向输入框的 id。 */
function Label({ className, ...props }: React.ComponentProps<typeof LabelPrimitive.Root>) {
  return (
    <LabelPrimitive.Root
      data-slot="label"
      className={cn("text-label-md text-muted-foreground", className)}
      {...props}
    />
  );
}

/** 输入框下方的说明或出错原因。`error` 为真时用红色。 */
function FieldHint({
  className,
  error,
  ...props
}: React.ComponentProps<"p"> & { error?: boolean }) {
  return (
    <p
      className={cn(
        "text-label-sm",
        error ? "text-destructive" : "text-muted-foreground",
        className,
      )}
      {...props}
    />
  );
}

export { FieldHint, Input, Label, Textarea };
