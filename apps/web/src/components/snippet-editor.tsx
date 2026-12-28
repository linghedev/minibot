/** 对话代码块和片段页共用编辑弹窗，保存操作由页面注入。 */
import { createContext, useContext, useState } from "react";
import {
  createSnippetBodySchema,
  type CreateSnippetBody,
  type Snippet,
} from "@minibot/protocol/api";
import { Icon } from "#components/graphics/icon.tsx";
import {
  Dialog,
  DialogContent,
  DialogTitle,
  DialogDescription,
  DialogHeader,
  DialogFooter,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Save = (draft: { body: CreateSnippetBody; id?: string | undefined }) => Promise<unknown>;
const SaveContext = createContext<Save | null>(null);
/** 正式页面和设计稿分别提供保存方法。 */
export const SnippetSaveProvider = SaveContext.Provider;

type Origin = { messageId: string; content: string; language?: string };
type Props = { snippet?: Snippet; origin?: Origin };

/** 每次打开时读取最新正文，编辑中保留本地草稿。 */
export function SnippetEditor({ snippet, origin }: Props) {
  const save = useContext(SaveContext);
  const [open, setOpen] = useState(false);
  const [saved, setSaved] = useState(false);
  const action = useAction(async (body: CreateSnippetBody) => {
    const error = schemaProblem(createSnippetBodySchema, body);
    if (error) throw new Error(error);
    if (save) await save({ body, id: snippet?.id });
  });
  if (!save) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        if (!action.pending) {
          setOpen(value);
          action.reset();
        }
      }}
    >
      <DialogTrigger asChild>
        {snippet ? (
          <Button variant="ghost" size="icon-sm" aria-label="编辑片段">
            <Icon name="edit" />
          </Button>
        ) : origin ? (
          <Button size="sm" variant="outline">
            {saved ? "已保存到代码片段" : "保存为代码片段"}
          </Button>
        ) : (
          <Button>
            <Icon name="plus" />
            新建片段
          </Button>
        )}
      </DialogTrigger>
      <DialogContent className="max-h-[90dvh] max-w-xl overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{snippet ? "编辑代码片段" : "新建代码片段"}</DialogTitle>
          <DialogDescription>保存后，团队所有成员都可以查看和编辑。</DialogDescription>
        </DialogHeader>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={async (event) => {
            event.preventDefault();
            const data = new FormData(event.currentTarget);
            const field = (key: string) => String(data.get(key) ?? "");
            if (
              await action.run({
                title: field("title"),
                language: field("language"),
                content: field("content"),
                description: field("description"),
                messageId: origin?.messageId,
              })
            ) {
              setOpen(false);
              setSaved(true);
            }
          }}
        >
          <div className="grid grid-cols-3 gap-3">
            <Label className="col-span-2 grid gap-1.5">
              标题
              <Input
                name="title"
                defaultValue={snippet?.title}
                placeholder="例如，查看最近的提交"
              />
            </Label>
            <Label className="grid gap-1.5">
              语言
              <Input
                name="language"
                defaultValue={snippet?.language ?? origin?.language ?? (origin ? "text" : "")}
                placeholder="Shell"
              />
            </Label>
          </div>
          <Label className="grid min-w-0 gap-1.5">
            内容
            <Textarea
              className="max-h-72 min-h-40 font-mono"
              name="content"
              spellCheck={false}
              defaultValue={snippet?.content ?? origin?.content}
              placeholder="粘贴命令、配置或代码"
            />
          </Label>
          <Label className="grid gap-1.5">
            说明（可选）
            <Textarea
              name="description"
              className="min-h-16"
              defaultValue={snippet?.description}
              placeholder="什么时候用，需要替换哪些参数"
            />
          </Label>
          {action.error && (
            <FieldHint error role="alert">
              {action.error}
            </FieldHint>
          )}
          <DialogFooter>
            <Button variant="outline" disabled={action.pending} onClick={() => setOpen(false)}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "正在保存" : "保存"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
