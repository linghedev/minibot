/** 各类原文共用标记弹窗。只编辑自己的记录，其他成员的收藏不会覆盖本人的备注。 */
import { saveSchema, type SaveInput, type SavedItem } from "@minibot/protocol/api";
import { createContext, useContext, useState } from "react";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { Input } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Target = SaveInput["target"];
type Marks = {
  member: string;
  items: SavedItem[];
  save: (input: SaveInput) => Promise<void>;
  change: (id: string, done?: boolean) => Promise<void>;
  error?: string | undefined;
  retry: () => void;
  loading: boolean;
};
/** 独立阅读和公开分享没有登录成员，不展示标记入口。 */
export const MarksContext = createContext<Marks | null>(null);
function same(a: Target, b: Target) {
  return (
    a.id === b.id &&
    a.kind === b.kind &&
    ("seq" in a ? a.seq : undefined) === ("seq" in b ? b.seq : undefined) &&
    (a.kind !== "task" || (b.kind === "task" && a.dataset === b.dataset && a.row === b.row))
  );
}
function Editor({
  marks,
  item,
  target,
  close,
}: {
  marks: Marks;
  item: SavedItem | undefined;
  target: Target;
  close: () => void;
}) {
  const [mode, choose] = useState<SaveInput["mode"]>(item?.mode ?? "later");
  const [note, write] = useState(item?.note ?? "");
  const action = useAction(async (remove: boolean) => {
    if (remove && item) await marks.change(item.id);
    else {
      const input = { mode, note, target };
      const problem = schemaProblem(saveSchema, input);
      if (problem) throw new Error(problem);
      await marks.save(input);
    }
    close();
  });
  return (
    <DialogContent>
      <DialogHeader>
        <DialogTitle>{item ? "编辑标记" : "稍后处理或收藏"}</DialogTitle>
        <DialogDescription>
          {mode === "team" ? "团队成员都能看到这条收藏和备注。" : "仅自己可见"}
        </DialogDescription>
      </DialogHeader>
      <div className="flex gap-2">
        {(["later", "private"] as const).map((value) => (
          <Button
            key={value}
            variant={(value === "later") === (mode === "later") ? "default" : "outline"}
            aria-pressed={(value === "later") === (mode === "later")}
            onClick={() => choose(value)}
          >
            {value === "later" ? "稍后处理" : "收藏"}
          </Button>
        ))}
      </div>
      {mode !== "later" && (
        <label className="flex items-center gap-2 text-body-sm">
          <input
            type="checkbox"
            checked={mode === "team"}
            onChange={(e) => choose(e.target.checked ? "team" : "private")}
          />
          分享给团队
        </label>
      )}
      <label className="grid gap-2 text-label-lg">
        备注
        <Input
          value={note}
          onChange={(e) => write(e.target.value)}
          placeholder="写一句备注（选填）"
        />
      </label>
      {action.error && (
        <p role="alert" className="text-body-sm text-destructive">
          {action.error}
        </p>
      )}
      <DialogFooter>
        {item && (
          <Button
            variant="destructive"
            disabled={action.pending}
            onClick={() => void action.run(true)}
          >
            取消标记
          </Button>
        )}
        <Button variant="outline" onClick={close}>
          关闭
        </Button>
        <Button disabled={action.pending} onClick={() => void action.run(false)}>
          {action.pending ? "正在保存…" : "保存"}
        </Button>
      </DialogFooter>
    </DialogContent>
  );
}
/** 触发时才挂载表单，重新打开时使用最新备注。 */
export function SaveButton({ target, edit = false }: { target: Target; edit?: boolean }) {
  const marks = useContext(MarksContext);
  const [open, show] = useState(false);
  if (!marks) return null;
  const item = marks.items.find((i) => i.ownerId === marks.member && same(i.target, target));
  const label = item ? "编辑标记" : "稍后处理或收藏";
  return (
    <Dialog open={open} onOpenChange={show}>
      <DialogTrigger asChild>
        <Button
          variant="ghost"
          size={edit ? "sm" : "icon-sm"}
          aria-label={label}
          title={label}
          disabled={marks.loading}
        >
          {edit ? (
            "编辑标记"
          ) : (
            <Icon name={item ? "check" : "clock"} className={item ? "text-brand" : ""} />
          )}
        </Button>
      </DialogTrigger>
      {open &&
        (marks.error ? (
          <DialogContent>
            <DialogTitle>标记没取到</DialogTitle>
            <DialogDescription>{marks.error}</DialogDescription>
            <Button onClick={marks.retry}>重试</Button>
          </DialogContent>
        ) : (
          <Editor marks={marks} item={item} target={target} close={() => show(false)} />
        ))}
    </Dialog>
  );
}
