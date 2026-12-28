/** 需求池共用新建和评估表单。编辑时保留打开那一刻的数据和版本，列表刷新不覆盖输入。 */
import {
  createRequestSchema,
  updateRequestSchema,
  requestStatuses,
  requestPriorities,
  type PoolRequest,
  type CreateRequest,
  type UpdateRequest,
} from "@minibot/protocol/api";
import { filterRequests } from "./requests.logic.ts";
import { useState } from "react";
import { Link, useLocation, useNavigate } from "react-router";
import { Page, EmptyState } from "#components/layout/layout.tsx";
import { Icon } from "#components/graphics/icon.tsx";
import { Button } from "#components/ui/button.tsx";
import { Badge } from "#components/ui/badge.tsx";
import { Input, Textarea, Label, FieldHint } from "#components/ui/input.tsx";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "#components/ui/dialog.tsx";
import {
  Select,
  SelectTrigger,
  SelectValue,
  SelectContent,
  SelectItem,
} from "#components/ui/select.tsx";
import { usePaths } from "#lib/paths.ts";
import { useAction } from "#lib/use-action.ts";
import { schemaProblem } from "#lib/form.ts";

type Actions = {
  create: (body: CreateRequest) => Promise<void>;
  update: (id: string, body: UpdateRequest) => Promise<void>;
};
const blank: CreateRequest = {
  title: "",
  description: "",
  source: "",
  proposer: "",
  priority: "中",
};

function Choice<T extends string>({
  label,
  value,
  values,
  onChange,
}: {
  label: string;
  value: T;
  values: readonly T[];
  onChange: (value: T) => void;
}) {
  return (
    <Select
      value={value}
      onValueChange={(v) => {
        const item = values.find((x) => x === v);
        if (item) onChange(item);
      }}
    >
      <SelectTrigger aria-label={label}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {values.map((x) => (
          <SelectItem key={x} value={x}>
            {x}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}

function Editor({
  initial,
  close,
  create,
  update,
}: { initial: CreateRequest | PoolRequest; close: () => void } & Actions) {
  const paths = usePaths();
  const item = "id" in initial ? initial : undefined;
  const [form, set] = useState<UpdateRequest>({
    version: 1,
    status: "待评估",
    reason: "",
    followUp: "",
    ...initial,
  });
  const action = useAction(async () => {
    const schema = item ? updateRequestSchema : createRequestSchema;
    const error = schemaProblem(schema, form);
    if (error) throw new Error(error);
    if (item) await update(item.id, updateRequestSchema.parse(form));
    else await create(createRequestSchema.parse(form));
    close();
  });
  const origin = item?.origin;
  const field = (
    key: "title" | "description" | "source" | "proposer" | "reason" | "followUp",
    label: string,
    multi = false,
  ) => {
    const Control = multi ? Textarea : Input;
    return (
      <div className="grid gap-1.5">
        <Label htmlFor={key}>{label}</Label>
        <Control
          id={key}
          value={form[key]}
          onChange={(e) => set({ ...form, [key]: e.target.value })}
        />
      </div>
    );
  };
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open && !action.pending) close();
      }}
    >
      <DialogContent aria-describedby={undefined}>
        <DialogHeader>
          <DialogTitle>{item ? "需求详情" : "新建需求"}</DialogTitle>
        </DialogHeader>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            void action.run();
          }}
        >
          <div className="grid max-h-[60dvh] gap-4 overflow-y-auto p-1">
            {field("title", "标题")}
            {field("description", "说明", true)}
            <div className="grid grid-cols-2 gap-3">
              {field("source", "来源")}
              {field("proposer", "提出人")}
            </div>
            {origin && (
              <Link
                className="flex items-center gap-1 text-body-sm text-brand hover:underline"
                to={
                  origin.botId
                    ? paths.botMessage(origin.botId, origin.messageId)
                    : paths.chatMessage(origin.chatId, origin.messageId)
                }
              >
                <Icon name="link" />
                查看原消息
              </Link>
            )}
            {"messageId" in initial && initial.messageId && (
              <FieldHint>保存后可从需求详情回到原消息。</FieldHint>
            )}
            <div className="grid grid-cols-2 gap-3">
              {item && (
                <div className="grid gap-1.5">
                  <Label>状态</Label>
                  <Choice
                    label="状态"
                    values={requestStatuses}
                    value={form.status}
                    onChange={(status) => set({ ...form, status })}
                  />
                </div>
              )}
              <div className="grid gap-1.5">
                <Label>优先级</Label>
                <Choice
                  label="优先级"
                  values={requestPriorities}
                  value={form.priority}
                  onChange={(priority) => set({ ...form, priority })}
                />
              </div>
            </div>
            {form.status === "已采纳" ? (
              <div className="grid gap-1.5">
                {field("followUp", "后续动作", true)}
                <FieldHint>当前版本没有待办模块，后续动作只记录在这条需求里。</FieldHint>
              </div>
            ) : (
              item?.followUp && (
                <p className="text-body-sm whitespace-pre-wrap wrap-anywhere">
                  后续动作 · {item.followUp}
                </p>
              )
            )}
            {form.status === "不做"
              ? field("reason", "不做的原因（选填）", true)
              : item?.reason && (
                  <p className="text-body-sm whitespace-pre-wrap wrap-anywhere">
                    上次不做的原因 · {item.reason}
                  </p>
                )}
          </div>
          {action.error && (
            <FieldHint role="alert" error>
              {action.error}
            </FieldHint>
          )}
          <DialogFooter>
            <Button type="button" variant="outline" disabled={action.pending} onClick={close}>
              取消
            </Button>
            <Button type="submit" disabled={action.pending}>
              {action.pending ? "保存中…" : item ? "保存" : "加入需求池"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

/** 消息入口通过浏览器导航传草稿，关闭后清除，避免后退时再次收录。 */
export function RequestsView({ items, ...actions }: { items: PoolRequest[] } & Actions) {
  const location = useLocation();
  const navigate = useNavigate();
  const [editing, edit] = useState<CreateRequest | PoolRequest | undefined>(
    () => location.state?.requestDraft,
  );
  const [status, setStatus] = useState("全部状态");
  const [priority, setPriority] = useState("全部优先级");
  const [search, setSearch] = useState("");
  const visible = filterRequests(items, status, priority, search);
  const clear = () => {
    setSearch("");
    setStatus("全部状态");
    setPriority("全部优先级");
  };
  return (
    <Page
      title="需求池"
      actions={
        <Button onClick={() => edit(blank)}>
          <Icon name="plus" />
          新建需求
        </Button>
      }
    >
      {items.length === 0 ? (
        <EmptyState botId="requests" title="还没有需求">
          新建一条需求，或在消息的更多操作里选择「收进需求池」。
        </EmptyState>
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input
              type="search"
              aria-label="搜索需求"
              placeholder="搜索需求、来源或提出人"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
            <div className="grid grid-cols-2 gap-3">
              <Choice
                label="筛选状态"
                value={status}
                values={["全部状态", ...requestStatuses]}
                onChange={setStatus}
              />
              <Choice
                label="筛选优先级"
                value={priority}
                values={["全部优先级", ...requestPriorities]}
                onChange={setPriority}
              />
            </div>
          </div>
          <div>
            <div className="flex min-h-8 items-center justify-between text-label-md text-muted-foreground">
              <span>{visible.length} 条需求 · 优先级从高到低</span>
              {(search || status !== "全部状态" || priority !== "全部优先级") && (
                <Button variant="ghost" size="sm" onClick={clear}>
                  清除筛选
                </Button>
              )}
            </div>
            {visible.length === 0 ? (
              <p className="py-12 text-center text-body-sm text-muted-foreground">没有匹配的需求</p>
            ) : (
              <div className="mt-2 divide-y rounded-xl border bg-card">
                {visible.map((r) => (
                  <button
                    type="button"
                    className="flex w-full cursor-pointer items-center gap-3 px-4 py-4 text-left first:rounded-t-xl last:rounded-b-xl hover:bg-accent"
                    key={r.id}
                    onClick={() => edit(r)}
                  >
                    <Badge variant={r.priority === "高" ? "attention" : "outline"}>
                      {r.priority}
                    </Badge>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-body-md font-medium">{r.title}</div>
                      <div className="truncate text-body-sm text-muted-foreground">
                        {[
                          r.source,
                          r.proposer,
                          r.status === "不做" ? r.reason : r.followUp || r.description,
                        ]
                          .filter(Boolean)
                          .join(" · ")}
                      </div>
                    </div>
                    {r.origin && <Icon name="link" className="text-muted-foreground" />}
                    <Badge
                      variant={
                        r.status === "已完成"
                          ? "success"
                          : r.status === "进行中" || r.status === "已采纳"
                            ? "brand"
                            : "default"
                      }
                    >
                      {r.status}
                    </Badge>
                    <Icon name="chevron-right" className="text-muted-foreground" />
                  </button>
                ))}
              </div>
            )}
          </div>
        </>
      )}
      {editing && (
        <Editor
          update={actions.update}
          create={async (body) => {
            await actions.create(body);
            clear();
          }}
          initial={editing}
          close={() => {
            edit(undefined);
            if (location.state?.requestDraft)
              void navigate(location.pathname, { replace: true, state: null });
          }}
        />
      )}
    </Page>
  );
}
