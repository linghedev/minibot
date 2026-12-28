/** 个人指令按站点和成员保存在浏览器中。管理弹窗独立编辑，关闭时保留输入框草稿。 */
import { useMemo, useState, useSyncExternalStore } from "react";
import { Button } from "#components/ui/button.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import { Input, Textarea, Label } from "#components/ui/input.tsx";
import { readShortcuts, shortcutProblem, type Shortcut } from "./shortcuts.logic.ts";

function subscribe(refresh: () => void) {
  window.addEventListener("storage", refresh);
  window.addEventListener("shortcuts-changed", refresh);
  return () => {
    window.removeEventListener("storage", refresh);
    window.removeEventListener("shortcuts-changed", refresh);
  };
}

/** 切换成员时直接读取新成员的记录，同一窗口和其他标签页都能看到更新。 */
export function useShortcuts(member: string | undefined) {
  const key = "minibot:shortcuts:" + member;
  const raw = useSyncExternalStore(
    subscribe,
    () => {
      try {
        return member ? localStorage.getItem(key) : null;
      } catch {
        // 禁用站点存储时仍然允许发送消息，写入时在弹窗中报错。
        return null;
      }
    },
    () => null,
  );
  const saved = useMemo(() => readShortcuts(raw), [raw]);
  function save(items: Shortcut[]) {
    localStorage.setItem(key, JSON.stringify(items));
    window.dispatchEvent(new Event("shortcuts-changed"));
  }
  return { saved, save };
}

/** 名称不能覆盖当前可见的技能。保存失败时保留正在编辑的内容。 */
export function ShortcutDialog({
  saved,
  save,
  skills,
  close,
}: ReturnType<typeof useShortcuts> & { skills: readonly string[]; close: () => void }) {
  const [editing, setEditing] = useState<string>();
  const [remove, setRemove] = useState<string>();
  const [error, setError] = useState("");
  const item = saved.find((s) => s.name === editing);
  function write(next: Shortcut[]) {
    try {
      save(next);
      setEditing(undefined);
      setRemove(undefined);
      setError("");
    } catch {
      setError("保存失败，请检查浏览器是否允许存储数据");
    }
  }
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) close();
      }}
    >
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>
            {editing === undefined ? "我的指令" : editing ? "编辑指令" : "新建指令"}
          </DialogTitle>
          <DialogDescription>
            仅保存在当前浏览器。执行时，提示词和参数会发到当前对话。
          </DialogDescription>
        </DialogHeader>
        {editing === undefined ? (
          <>
            {!saved.length && (
              <p className="text-body-sm text-muted-foreground">
                还没有指令。可以把周报、翻译等常用提示保存下来。
              </p>
            )}
            {saved.map((s) => (
              <div key={s.name} className="flex items-center gap-2">
                <div className="min-w-0 flex-1 text-body-sm">
                  <p className="truncate font-medium">/{s.name}</p>
                  <p className="line-clamp-2 text-muted-foreground wrap-anywhere">{s.prompt}</p>
                </div>
                {remove === s.name ? (
                  <>
                    <Button size="sm" variant="ghost" onClick={() => setRemove(undefined)}>
                      取消
                    </Button>
                    <Button
                      size="sm"
                      variant="destructive"
                      onClick={() => write(saved.filter((x) => x.name !== s.name))}
                    >
                      确认删除
                    </Button>
                  </>
                ) : (
                  <>
                    <Button
                      size="sm"
                      variant="ghost"
                      onClick={() => {
                        setError("");
                        setEditing(s.name);
                      }}
                    >
                      编辑
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setRemove(s.name)}>
                      删除
                    </Button>
                  </>
                )}
              </div>
            ))}
            <DialogFooter>
              <Button
                onClick={() => {
                  setError("");
                  setEditing("");
                }}
              >
                新建指令
              </Button>
            </DialogFooter>
          </>
        ) : (
          <form
            className="grid gap-3"
            onSubmit={(e) => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const next = {
                name: String(data.get("name")).trim(),
                prompt: String(data.get("prompt")).trim(),
                hint: String(data.get("hint")).trim(),
              };
              const problem = shortcutProblem(next);
              if (problem) return setError(problem);
              const others = saved.filter((s) => s.name !== editing);
              if (others.some((s) => s.name === next.name) || skills.includes(next.name))
                return setError("已有同名指令或技能，请换个名称");
              write([...others, next]);
            }}
          >
            <Label htmlFor="command-name">指令名称</Label>
            <Input
              id="command-name"
              name="name"
              placeholder="周报"
              defaultValue={item?.name}
              maxLength={32}
              required
            />
            <Label htmlFor="command-prompt">提示词</Label>
            <Textarea
              id="command-prompt"
              name="prompt"
              placeholder="把以下进展按已完成、风险和下周计划整理成周报。"
              defaultValue={item?.prompt}
              required
              maxLength={16000}
            />
            <Label htmlFor="command-hint">参数提示（填写后，执行时必须提供参数）</Label>
            <Input
              id="command-hint"
              name="hint"
              placeholder="粘贴本周进展"
              defaultValue={item?.hint}
              maxLength={100}
            />
            <DialogFooter>
              <Button
                type="button"
                variant="ghost"
                onClick={() => {
                  setEditing(undefined);
                  setError("");
                }}
              >
                取消
              </Button>
              <Button type="submit">保存</Button>
            </DialogFooter>
          </form>
        )}
        {error && (
          <p role="alert" className="text-label-md text-destructive">
            {error}
          </p>
        )}
      </DialogContent>
    </Dialog>
  );
}
