/** 应用编辑弹窗。提交前用协议校验，请求成功才关闭。关闭后重开时从最新数据初始化表单。 */
import { type ReactElement, type ReactNode, useState } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { FieldHint } from "#components/ui/input.tsx";
import { useAction } from "#lib/use-action.ts";

/** 子表单通过 close 结束编辑，弹窗只在打开期间保留临时输入。 */
export function AppDialog({
  trigger,
  title,
  description,
  children,
}: {
  trigger: ReactElement;
  title: string;
  description: string;
  children: (close: () => void) => ReactNode;
}) {
  const [open, setOpen] = useState(false);
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger asChild>{trigger}</DialogTrigger>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{title}</DialogTitle>
          <DialogDescription>{description}</DialogDescription>
        </DialogHeader>
        {children(() => setOpen(false))}
      </DialogContent>
    </Dialog>
  );
}

/** 表单验证失败时保留当前选择，只有尝试提交后才显示错误。 */
export function AppForm({
  close,
  action = "保存",
  disabled,
  onSave,
  children,
}: {
  close: () => void;
  action?: string;
  disabled?: boolean;
  onSave: (form: FormData) => Promise<unknown>;
  children: ReactNode;
}) {
  const save = useAction(onSave);
  return (
    <form
      className="flex min-w-0 flex-col gap-4"
      onSubmit={async (event) => {
        event.preventDefault();
        if (!save.pending && !disabled && (await save.run(new FormData(event.currentTarget))))
          close();
      }}
      onChange={save.reset}
    >
      <fieldset className="flex min-w-0 flex-col gap-4" disabled={save.pending}>
        {children}
      </fieldset>
      {save.error && (
        <FieldHint error role="alert">
          {save.error}
        </FieldHint>
      )}
      <DialogFooter>
        <Button className="max-md:h-10" variant="outline" disabled={save.pending} onClick={close}>
          取消
        </Button>
        <Button className="max-md:h-10" type="submit" disabled={disabled || save.pending}>
          {save.pending ? "正在" + action : action}
        </Button>
      </DialogFooter>
    </form>
  );
}
