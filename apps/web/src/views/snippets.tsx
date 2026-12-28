/** 团队代码片段按原文展示和复制，搜索只匹配标题、语言和正文。 */
import { useState } from "react";
import { Link } from "react-router";
import type { Snippet } from "@minibot/protocol/api";
import { Page, EmptyState, PLACEHOLDER_BOT_ID } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { CopyField } from "#components/copy-field.tsx";
import { SnippetEditor } from "#components/snippet-editor.tsx";
import { Input, FieldHint } from "#components/ui/input.tsx";
import { Button } from "#components/ui/button.tsx";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogTrigger,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogCancel,
} from "#components/ui/alert-dialog.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";

type Remove = (id: string) => Promise<unknown>;
function DeleteSnippet({ snippet, onRemove }: { snippet: Snippet; onRemove: Remove }) {
  const [open, setOpen] = useState(false);
  const action = useAction(onRemove);
  return (
    <AlertDialog
      open={open}
      onOpenChange={(value) => {
        if (!action.pending) {
          action.reset();
          setOpen(value);
        }
      }}
    >
      <AlertDialogTrigger asChild>
        <Button variant="destructive" size="icon-sm" aria-label="删除片段">
          <Icon name="trash" />
        </Button>
      </AlertDialogTrigger>
      <AlertDialogContent>
        <AlertDialogTitle>删除「{snippet.title}」？</AlertDialogTitle>
        <AlertDialogDescription>所有成员都会失去这个片段。原消息会保留。</AlertDialogDescription>
        {action.error && (
          <FieldHint error role="alert">
            {action.error}
          </FieldHint>
        )}
        <AlertDialogFooter>
          <AlertDialogCancel disabled={action.pending}>取消</AlertDialogCancel>
          <Button
            variant="destructive-soft"
            disabled={action.pending}
            onClick={async () => {
              if (await action.run(snippet.id)) setOpen(false);
            }}
          >
            {action.pending ? "正在删除" : "删除"}
          </Button>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  );
}

/** 搜索结果沿用最近编辑顺序。 */
export function SnippetsView({ items, onRemove }: { items: Snippet[]; onRemove: Remove }) {
  const [search, setSearch] = useState("");
  const paths = usePaths();
  const term = search.trim().toLowerCase();
  const shown = items.filter((item) =>
    [item.title, item.content, item.language].some((field) => field.toLowerCase().includes(term)),
  );
  return (
    <Page narrow title="代码片段" actions={<SnippetEditor />}>
      <Input
        type="search"
        aria-label="搜索代码片段"
        placeholder="搜索标题、内容或语言"
        value={search}
        onChange={(event) => setSearch(event.target.value)}
      />
      {!items.length ? (
        <EmptyState botId={PLACEHOLDER_BOT_ID} title="还没有代码片段">
          新建片段，或在对话的代码块下方选择「保存为代码片段」，与团队共享。
        </EmptyState>
      ) : !shown.length ? (
        <EmptyState botId={PLACEHOLDER_BOT_ID} title="没有匹配的代码片段">
          <Button variant="outline" onClick={() => setSearch("")}>
            清除搜索
          </Button>
        </EmptyState>
      ) : (
        shown.map((item) => {
          const { source } = item;
          return (
            <article key={item.id} className="min-w-0 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-title font-semibold wrap-anywhere">{item.title}</h2>
                <span className="font-mono text-mono-md wrap-anywhere text-muted-foreground">
                  {item.language}
                </span>
                <div className="ml-auto flex items-center gap-1">
                  {source && (
                    <Button asChild size="sm" variant="ghost">
                      <Link
                        to={
                          source.botId
                            ? paths.botMessage(source.botId, source.messageId)
                            : paths.chatMessage(source.chatId, source.messageId)
                        }
                      >
                        <Icon name="link" />
                        跳回原消息
                      </Link>
                    </Button>
                  )}
                  <SnippetEditor snippet={item} />
                  <DeleteSnippet snippet={item} onRemove={onRemove} />
                </div>
              </div>
              {item.description && (
                <p className="text-body-sm whitespace-pre-wrap wrap-anywhere text-muted-foreground">
                  {item.description}
                </p>
              )}
              <CopyField value={item.content} multiline className="[&_pre]:max-h-80" />
            </article>
          );
        })
      )}
    </Page>
  );
}
