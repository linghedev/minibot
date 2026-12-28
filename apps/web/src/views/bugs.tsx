/** 缺陷按更新时间排列。编辑时保留打开瞬间的数据，避免在线更新打断输入。 */
import {
  bugStatuses,
  bugSeverities,
  createBugSchema,
  updateBugSchema,
  type Bug,
  type Member,
  type CreateBug,
  type UpdateBug,
} from "@minibot/protocol/api";
import { useState } from "react";
import { Link } from "react-router";
import { Page } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Input, Label, Textarea } from "#components/ui/input.tsx";
import { Dialog, DialogContent, DialogTitle, DialogFooter } from "#components/ui/dialog.tsx";
import {
  Select,
  SelectTrigger,
  SelectContent,
  SelectItem,
  SelectValue,
} from "#components/ui/select.tsx";
import { usePaths } from "#lib/paths.ts";
import { schemaProblem } from "#lib/form.ts";
import { useAction } from "#lib/use-action.ts";

type Props = {
  bugs: Bug[];
  members: Member[];
  draft: { messageId: string; text: string } | null;
  onClear: () => void;
  onSave: (change: { body: CreateBug } | { id: string; body: UpdateBug }) => Promise<unknown>;
};
function Choice({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: readonly string[] | Pick<Member, "id" | "name">[];
  onChange: (value: string) => void;
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {options.map((item) =>
          typeof item === "string" ? (
            <SelectItem key={item} value={item}>
              {item}
            </SelectItem>
          ) : (
            <SelectItem key={item.id} value={item.id}>
              {item.name}
            </SelectItem>
          ),
        )}
      </SelectContent>
    </Select>
  );
}
function Editor({
  bug,
  members,
  draft,
  onSave,
  close,
}: { bug: Bug | null; close: () => void } & Pick<Props, "members" | "draft" | "onSave">) {
  const [title, setTitle] = useState(bug?.title ?? draft?.text.split("\n")[0]?.slice(0, 160) ?? "");
  const [steps, setSteps] = useState(bug?.steps ?? draft?.text ?? "");
  const [severity, setSeverity] = useState<string>(bug?.severity ?? "中");
  const [owner, setOwner] = useState(bug?.ownerId ?? "未指派");
  const [status, setStatus] = useState<string>(bug?.status ?? "待处理");
  const save = useAction(async (next: string) => {
    const fields = {
      title,
      steps,
      severity,
      ownerId: owner === "未指派" ? null : owner,
      status: next,
      revision: bug?.revision,
      messageId: draft?.messageId ?? null,
    };
    const issue = schemaProblem(bug ? updateBugSchema : createBugSchema, fields);
    if (issue) throw new Error(issue);
    await onSave(
      bug
        ? { id: bug.id, body: updateBugSchema.parse(fields) }
        : { body: createBugSchema.parse(fields) },
    );
    close();
  });
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !save.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined} className="max-h-[90dvh] overflow-y-auto">
        <DialogTitle>{bug ? "编辑缺陷" : "新建缺陷"}</DialogTitle>
        <form
          className="grid min-w-0 gap-4"
          onSubmit={(event) => {
            event.preventDefault();
            void save.run(status);
          }}
        >
          <div className="grid gap-1.5">
            <Label htmlFor="bug-title">标题</Label>
            <Input
              id="bug-title"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="哪里出了问题？"
            />
          </div>
          <div className="grid gap-1.5">
            <Label htmlFor="bug-steps">复现步骤</Label>
            <Textarea
              id="bug-steps"
              value={steps}
              onChange={(e) => setSteps(e.target.value)}
              placeholder="做了什么？预期和实际结果有什么不同？"
            />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div className="grid min-w-0 gap-1.5">
              <Label>严重程度</Label>
              <Choice
                label="严重程度"
                value={severity}
                options={bugSeverities}
                onChange={setSeverity}
              />
            </div>
            <div className="grid min-w-0 gap-1.5">
              <Label>负责人</Label>
              <Choice
                label="负责人"
                value={owner}
                options={[{ id: "未指派", name: "未指派" }, ...members]}
                onChange={setOwner}
              />
            </div>
          </div>
          {bug && (
            <div className="grid gap-1.5">
              <Label>状态</Label>
              <Choice label="状态" value={status} options={bugStatuses} onChange={setStatus} />
            </div>
          )}
          {draft && (
            <p className="text-body-sm text-muted-foreground">
              保存后，团队成员可从缺陷跳回原消息。
            </p>
          )}
          {save.error && (
            <p role="alert" className="text-body-sm text-destructive">
              {save.error}
            </p>
          )}
          <DialogFooter>
            {(bug?.status === "已关闭" || bug?.status === "已修复") && (
              <Button
                type="button"
                variant="outline"
                disabled={save.pending}
                onClick={() => void save.run("待处理")}
              >
                重新打开
              </Button>
            )}
            <Button type="button" variant="ghost" disabled={save.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={save.pending}>
              {save.pending ? "保存中…" : bug ? "保存" : "创建缺陷"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 三项筛选取交集。新建成功后清除筛选，方便直接核对新记录。 */
export function BugsView({ bugs, members, draft, onClear, onSave }: Props) {
  const paths = usePaths();
  const [editing, setEditing] = useState<Bug | null | undefined>();
  const [status, setStatus] = useState("全部状态");
  const [severity, setSeverity] = useState("全部严重程度");
  const [owner, setOwner] = useState("全部负责人");
  const visible = bugs.filter(
    (b) =>
      (status === "全部状态" || status === b.status) &&
      (severity === "全部严重程度" || severity === b.severity) &&
      (owner === "全部负责人" || owner === (b.ownerId ?? "未指派")),
  );
  function reset() {
    setStatus("全部状态");
    setSeverity("全部严重程度");
    setOwner("全部负责人");
  }
  return (
    <Page
      title="缺陷"
      actions={
        <Button onClick={() => setEditing(null)}>
          <Icon name="plus" />
          新建缺陷
        </Button>
      }
    >
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 sm:items-center">
        <Choice
          label="筛选状态"
          value={status}
          options={["全部状态", ...bugStatuses]}
          onChange={setStatus}
        />
        <Choice
          label="筛选严重程度"
          value={severity}
          options={["全部严重程度", ...bugSeverities]}
          onChange={setSeverity}
        />
        <Choice
          label="筛选负责人"
          value={owner}
          options={[
            { id: "全部负责人", name: "全部负责人" },
            { id: "未指派", name: "未指派" },
            ...members,
          ]}
          onChange={setOwner}
        />
        <div className="flex items-center justify-end gap-1 text-label-md text-muted-foreground">
          {visible.length} 条
          {(status !== "全部状态" || owner !== "全部负责人" || severity !== "全部严重程度") && (
            <Button variant="ghost" size="sm" onClick={reset}>
              清除筛选
            </Button>
          )}
        </div>
      </div>
      {visible.length === 0 ? (
        <p className="py-16 text-center text-body-md text-muted-foreground">
          {bugs.length
            ? "没有符合筛选条件的缺陷"
            : "暂无缺陷。也可以在对话消息菜单中选择「记为缺陷」。"}
        </p>
      ) : (
        <ul className="divide-y rounded-lg border bg-card">
          {visible.map((b) => {
            const source = b.source;
            return (
              <li key={b.id} className="flex flex-wrap items-center gap-x-4 px-4 py-3">
                <button
                  type="button"
                  className="flex min-w-0 flex-1 basis-72 cursor-pointer flex-col gap-1.5 text-left"
                  onClick={() => setEditing(b)}
                >
                  <span className="flex flex-wrap items-center gap-2 text-label-md">
                    <span
                      className={
                        b.severity === "严重"
                          ? "text-destructive"
                          : b.severity === "高"
                            ? "text-attention"
                            : "text-muted-foreground"
                      }
                    >
                      {b.severity}
                    </span>
                    <span
                      className={b.status === "修复中" ? "text-brand" : "text-muted-foreground"}
                    >
                      {b.status}
                    </span>
                    <span className="truncate text-muted-foreground">
                      {members.find((m) => m.id === b.ownerId)?.name ?? "未指派"}
                    </span>
                  </span>
                  <span className="text-body-md font-medium wrap-anywhere hover:underline">
                    {b.title}
                  </span>
                  {b.steps && (
                    <span className="line-clamp-2 text-body-sm wrap-anywhere text-muted-foreground">
                      {b.steps}
                    </span>
                  )}
                </button>
                <div className="flex items-center gap-3 text-label-md text-muted-foreground">
                  {source && (
                    <Link
                      className="text-brand hover:underline"
                      to={
                        source.botId
                          ? paths.botMessage(source.botId, source.messageId)
                          : paths.chatMessage(source.chatId, source.messageId)
                      }
                    >
                      查看原消息
                    </Link>
                  )}
                  <time dateTime={new Date(b.updatedAt).toISOString()}>
                    {new Date(b.updatedAt).toLocaleDateString()}
                  </time>
                  <Button
                    variant="ghost"
                    size="icon-sm"
                    aria-label={"编辑 " + b.title}
                    onClick={() => setEditing(b)}
                  >
                    <Icon name="edit" />
                  </Button>
                </div>
              </li>
            );
          })}
        </ul>
      )}
      {(editing !== undefined || draft) && (
        <Editor
          bug={editing ?? null}
          draft={draft}
          members={members}
          onSave={async (change) => {
            await onSave(change);
            if (!("id" in change)) reset();
          }}
          close={() => {
            setEditing(undefined);
            if (draft) onClear();
          }}
        />
      )}
    </Page>
  );
}
