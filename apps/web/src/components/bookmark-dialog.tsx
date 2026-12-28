/** 书签页和消息菜单共用表单。只在打开弹窗时读取初始值，远端刷新不覆盖输入。 */
import { bookmarkBodySchema, type BookmarkBody } from "@minibot/protocol/api";
import { createContext, useState } from "react";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogDescription,
  DialogFooter,
} from "./ui/dialog.tsx";
import { Input, Label, Textarea } from "./ui/input.tsx";
import { Button } from "./ui/button.tsx";

/** 从消息选定的链接，标题可在保存前修改。 */
export type MessageLink = { messageId: string; title: string; url: string };
/** 未提供回调时，消息菜单隐藏保存操作。 */
export const BookmarkFromChat = createContext<((link: MessageLink) => void) | null>(null);

/** 成功后关闭，失败时保留输入内容和错误提示。 */
export function BookmarkDialog({
  initial,
  editing,
  categories,
  onSave,
  onClose,
}: {
  initial: Partial<BookmarkBody>;
  editing?: boolean;
  categories: string[];
  onSave: (body: BookmarkBody) => Promise<void>;
  onClose: () => void;
}) {
  const [title, setTitle] = useState(initial.title ?? "");
  const [url, setUrl] = useState(initial.url ?? "");
  const [description, setDescription] = useState(initial.description ?? "");
  const [category, setCategory] = useState(initial.category ?? "");
  const save = useAction(async () => {
    const body = { title, url, description, category };
    const problem = schemaProblem(bookmarkBodySchema, body);
    if (problem) throw new Error(problem);
    await onSave(body);
    onClose();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) onClose();
      }}
    >
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? "编辑书签" : "新增书签"}</DialogTitle>
          <DialogDescription>团队成员都能查看和编辑这条书签。</DialogDescription>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void save.run();
          }}
          onChange={save.reset}
        >
          <Label>
            标题
            <Input
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="例如，项目仓库"
            />
          </Label>
          <Label>
            网址
            <Input
              inputMode="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://"
            />
          </Label>
          <Label>
            分类
            <Input
              list="bookmark-categories"
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              placeholder="选择或输入分类（选填）"
            />
          </Label>
          <datalist id="bookmark-categories">
            {categories.map((c) => (
              <option key={c} value={c} />
            ))}
          </datalist>
          <Label>
            说明
            <Textarea
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="什么时候会用到这个链接？（选填）"
            />
          </Label>
          {save.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {save.error}
            </p>
          )}
          <DialogFooter>
            <Button type="button" variant="ghost" disabled={save.pending} onClick={onClose}>
              取消
            </Button>
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "保存中…" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
