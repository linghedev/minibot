/**
 * 资料库里的在线文档。交付者是历史署名，维护者是今后处理请求的 Bot。
 * 导入、交接和回收站操作只出现在团队管理入口，阅读器里没有这些按钮。
 */
import { SaveButton } from "#components/save-button.tsx";
import type { ApiBody, Bot, DocSummary, WriteScope } from "@minibot/protocol/api";
import { useRef, useState } from "react";
import { Permissions } from "./permissions.tsx";
import { Link } from "react-router";
import { BotAvatar } from "#components/graphics/bot-avatar.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "#components/ui/dialog.tsx";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "#components/ui/select.tsx";
import { usePaths } from "#lib/paths.ts";
import { docEntry } from "#lib/docs/history.ts";
import { formatTime } from "#lib/text/format.ts";
import { zh } from "#lib/text/spacing.ts";
import { useAction } from "#lib/use-action.ts";

/** 修改成功后由页面刷新列表。 */
export type ManageDoc = (
  doc: DocSummary,
  action: ApiBody<"POST /api/docs/:id/manage">,
) => Promise<unknown> | void;

/** 只在打开权限管理后读取名单和列定义。 */
export type LoadAccess = (doc: DocSummary) => Promise<WriteScope[]>;

/** 选中后由宿主校验离线包，失败时可以再次选择同一文件。 */
export function ImportDoc({ onImport }: { onImport: (file: File) => Promise<void> }) {
  const input = useRef<HTMLInputElement>(null);
  const action = useAction(onImport);
  return (
    <div className="flex flex-col items-end gap-1">
      <input
        type="file"
        hidden
        ref={input}
        accept=".mdoc"
        onChange={(event) => {
          const file = event.target.files?.[0];
          event.target.value = "";
          if (file) void action.run(file);
        }}
      />
      <Button variant="outline" onClick={() => input.current?.click()} disabled={action.pending}>
        {action.pending ? "正在导入" : "导入 .mdoc"}
      </Button>
      {action.error && (
        <p role="alert" className="text-label-sm text-destructive">
          {action.error}
        </p>
      )}
    </div>
  );
}

function Management({
  doc,
  bots,
  onManage,
  onAccess,
}: {
  doc: DocSummary;
  bots: readonly Bot[];
  onManage: ManageDoc;
  onAccess?: LoadAccess | undefined;
}) {
  const [access, accessPage] = useState<WriteScope[]>();
  const load = useAction(async () => {
    if (onAccess) accessPage(await onAccess(doc));
  });
  const [open, show] = useState(false);
  const [confirm, ask] = useState(false);
  const [title, change] = useState("");
  const [owner, choose] = useState(doc.maintainer ?? "");
  const trash = doc.trashedAt !== null;
  const action = useAction(async (body: Parameters<ManageDoc>[1]) => {
    await onManage(doc, body);
    show(false);
  });
  return (
    <Dialog
      open={open}
      onOpenChange={(next) => {
        if (action.pending || load.pending) return;
        accessPage(undefined);
        load.reset();
        action.reset();
        show(next);
        ask(false);
        change("");
        choose(doc.maintainer ?? "");
      }}
    >
      <DialogTrigger asChild>
        <Button variant="ghost" size="icon-sm" aria-label={zh`管理${doc.title}`}>
          <Icon name="settings" />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto">
        {access ? (
          <Permissions
            scopes={access}
            bots={bots}
            onBack={() => accessPage(undefined)}
            onSave={async (body) => {
              await onManage(doc, body);
              show(false);
            }}
          />
        ) : (
          <>
            <DialogHeader>
              <DialogTitle>{doc.title}</DialogTitle>
              <DialogDescription>
                {confirm
                  ? trash
                    ? "文档、历史记录和分享链接将永久删除。输入完整标题确认。"
                    : "移入回收站后，所有人都无法查看，分享和关联的例行任务也会暂停。"
                  : trash
                    ? "恢复后重新开放访问，跳过暂停期间的例行任务。"
                    : "维护者负责处理未指定执行者的请求。交接不会改变交付署名。"}
              </DialogDescription>
            </DialogHeader>
            {!confirm && !trash && (
              <Select value={owner} onValueChange={choose}>
                <SelectTrigger aria-label="文档维护者">
                  <SelectValue placeholder="指定维护者" />
                </SelectTrigger>
                <SelectContent>
                  {bots.map((bot) => (
                    <SelectItem value={bot.id} key={bot.id}>
                      {bot.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
            {!confirm && !trash && onAccess && (
              <div>
                <Button
                  size="sm"
                  variant="outline"
                  onClick={() => void load.run()}
                  disabled={load.pending || action.pending}
                >
                  {load.pending ? "正在读取" : "Bot 修改权限"}
                </Button>
                {load.error && (
                  <p role="alert" className="text-body-sm text-destructive">
                    {load.error}
                  </p>
                )}
              </div>
            )}
            {confirm && trash && (
              <Input
                aria-label="完整文档名"
                placeholder={doc.title}
                value={title}
                onChange={(event) => change(event.target.value)}
              />
            )}
            {action.error && (
              <p className="text-body-sm text-destructive" role="alert">
                {action.error}
              </p>
            )}
            <DialogFooter>
              {confirm ? (
                <>
                  <Button
                    variant="outline"
                    disabled={action.pending}
                    onClick={() => {
                      action.reset();
                      ask(false);
                    }}
                  >
                    取消
                  </Button>
                  <Button
                    variant="destructive-soft"
                    disabled={action.pending || (trash && title !== doc.title)}
                    onClick={() =>
                      void action.run(trash ? { op: "purge", title } : { op: "trash" })
                    }
                  >
                    {action.pending ? "正在处理" : trash ? "永久删除" : "确认移入回收站"}
                  </Button>
                </>
              ) : (
                <>
                  <Button
                    variant="destructive"
                    disabled={action.pending}
                    onClick={() => {
                      action.reset();
                      ask(true);
                    }}
                  >
                    {trash ? "永久删除" : "移入回收站"}
                  </Button>
                  <Button
                    disabled={action.pending || (!trash && (!owner || owner === doc.maintainer))}
                    onClick={() =>
                      void action.run(
                        trash ? { op: "restore" } : { op: "maintainer", botId: owner },
                      )
                    }
                  >
                    {action.pending ? "正在保存" : trash ? "恢复文档" : "保存维护者"}
                  </Button>
                </>
              )}
            </DialogFooter>
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}

/** 和文件按同一时间分组。回收站条目只开放管理入口。 */
export function DocRow({
  doc,
  bots,
  team,
  now,
  onManage,
  onAccess,
}: {
  doc: DocSummary;
  bots: readonly Bot[];
  team: boolean;
  now: number;
  onManage?: ManageDoc | undefined;
  onAccess?: LoadAccess | undefined;
}) {
  const paths = usePaths();
  const owner = bots.find((item) => item.id === doc.maintainer);
  const main =
    "flex min-w-0 flex-1 basis-0 items-center gap-3 self-stretch py-2 text-left @max-2xl:basis-full";
  const body = (
    <>
      <span className="flex size-8 shrink-0 items-center justify-center rounded-md bg-brand-container text-brand">
        <Icon name="file" />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-body-sm font-medium">{doc.title}</span>
        <span className="truncate text-label-sm text-muted-foreground">
          {doc.summary || "在线文档"}
        </span>
      </span>
    </>
  );
  return (
    <li className="flex min-h-14 flex-wrap items-center gap-x-3 border-b px-4 last:border-b-0 hover:bg-accent @max-2xl:pb-2">
      {doc.trashedAt === null ? (
        <Link className={main} to={paths.doc(doc.id)} state={docEntry}>
          {body}
        </Link>
      ) : (
        <div className={main}>{body}</div>
      )}
      <div className="flex min-w-0 items-center gap-3 text-label-sm text-muted-foreground @max-2xl:w-full @md:@max-2xl:pl-11 @max-md:gap-2">
        {team && (
          <span className="flex min-w-0 items-center gap-1.5 text-foreground @2xl:w-28">
            {bots.some((bot) => bot.id === doc.botId) && <BotAvatar id={doc.botId} size={20} />}
            <span className="truncate">{doc.botName}</span>
          </span>
        )}
        <span className="min-w-0 truncate @2xl:w-32">
          {doc.trashedAt !== null ? "已移入回收站" : owner ? zh`${owner.name}维护` : "待指定维护者"}
        </span>
        <span className="whitespace-nowrap tabular-nums @2xl:w-24">
          {formatTime(doc.trashedAt ?? doc.deliveredAt ?? doc.updatedAt, now)}
        </span>
        <span className="ml-auto flex items-center justify-end @sm:w-14">
          {doc.trashedAt === null && <SaveButton target={{ kind: "doc", id: doc.id }} />}
          {onManage && <Management doc={doc} bots={bots} onManage={onManage} onAccess={onAccess} />}
          {doc.trashedAt === null && (
            <Button asChild size="icon-sm" variant="ghost">
              <Link to={paths.doc(doc.id)} state={docEntry} aria-label="打开在线文档">
                <Icon name="chevron-right" />
              </Link>
            </Button>
          )}
        </span>
      </div>
    </li>
  );
}
